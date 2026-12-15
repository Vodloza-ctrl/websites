// Public staging preview entry. Every resource requires the same expiring capability.
export default {
  async fetch(req, env) {
    const u=new URL(req.url);
    const published=u.pathname.startsWith("/site/");
    const match=u.pathname.match(/^\/(?:site|view)\/([a-zA-Z0-9_-]+)(?:\/([a-f0-9]{32}))?$/);
    const deny=()=>new Response("Unavailable",{status:404});
    if (!match || req.method!=="GET") return deny();
    const [,id,image]=match;
    const token=u.searchParams.get("preview_token");
    if (published) {
      if (!await env.DB.prepare("SELECT id FROM sites WHERE id=? AND status='published' AND expires_at>unixepoch()").bind(id).first()) return deny();
    } else if (!token || !(await checkPreviewToken(env.DB,token,id))) return deny();
    const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer",
      "X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff"};
    if (image) {
      if (!await env.DB.prepare("SELECT id FROM wa_photos WHERE site_id=? AND id=?").bind(id,image).first()) return deny();
      const asset=await env.ASSETS.get("sites/"+id+"/wa/"+image);
      if (!asset) return deny();
      return new Response(asset.body,{headers:{...headers,"Content-Type":asset.httpMetadata.contentType}});
    }
    const site=await env.DB.prepare("SELECT draft_subdomain FROM sites WHERE id=?").bind(id).first();
    if (!site) return deny();
    const response=await handlePublic(req,env,site.draft_subdomain);
    if (!response.ok) return deny();
    const photos=(await env.DB.prepare("SELECT id,role,label FROM wa_photos WHERE site_id=? ORDER BY rowid").bind(id).all()).results;
    const src=p=>u.pathname+"/"+p.id+(published?"":"?preview_token="+encodeURIComponent(token));
    const figures=photos.map(p=>'<figure><img loading="lazy" style="width:100%" src="'+src(p)+'"><figcaption>'+esc(p.role+" · "+p.label)+'</figcaption></figure>').join("");
    const gallery='<section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">'+figures+'</section>';
    let html=(await response.text()).replace('</body>',gallery+'</body>');
    const logo=photos.find(p=>p.role==="logo");
    if(logo) html=html.replace(/<body[^>]*>/i,m=>m+'<img style="max-width:130px" src="'+src(logo)+'">');
    return new Response(html,{headers:{...headers,"Content-Type":"text/html;charset=utf-8",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox"}});
  }
};
