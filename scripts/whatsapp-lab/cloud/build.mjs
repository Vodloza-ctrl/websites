// Compile the offline lab into a browser-only simulation with no remote data access.
import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
function swap(s, start, end, value) {
  const a = s.indexOf(start),
    b = s.indexOf(end, a + 1);
  if (a < 0 || b < 0) throw Error("Missing build marker " + start);
  return s.slice(0, a) + value + s.slice(b);
}
let m = read("../model.mjs");
m = swap(
  m,
  "import",
  "export function requireThat",
  `
const id=()=>crypto.randomUUID().replaceAll('-','')
const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).join(',')
`,
);
m = swap(
  m,
  "  const r = await send",
  "  function view",
  `
}
function lab(){
 const key=null, generate=prepare
 const read=()=>JSON.parse(localStorage.getItem('demo-state')||'null')
 const save=state=>localStorage.setItem('demo-state',JSON.stringify(state))
`,
);
m = swap(m, 'db.prepare("UPDATE', 'throw new Error("Invalid code', "save(s);");
m = swap(
  m,
  "const result = existing",
  "return { code };",
  `requireThat((read()?.revision??0)===s.revision-1,'Refresh to see the latest edit.')
save(s);
`,
);
m = m
  .replaceAll("hash(code)", "await hash(code)")
  .replaceAll("hash(String(text))", "await hash(String(text))")
  .replaceAll("export ", "");
m = m.replace(
  "s.mode = copy.mode;",
  "s.mode = copy.mode; s.design=copy;localStorage.removeItem('studio-choice');",
);
let ui = swap(
  read("../stage/app.js"),
  "const fresh",
  "const questions",
  "const store=lab();\n",
);
ui = swap(
  ui,
  "const res = await fetch",
  "if (next.error)",
  `
const result=op==='read'?{}:await store.act('demo',actor,{op,revision:s.dashboard?.revision,...args})
const next={...result,dashboard:store.view('demo','Dashboard'),chat:store.view('demo','WhatsApp')}
`,
)
  .replace('"labKey"', '"demo-state"')
  .replace(
    '$("error").textContent = e.message;',
    `$("error").textContent=e.message;if(e.message==='Invalid code')s.dashboard.revision=store.view('demo','Dashboard').revision;`,
  );
ui = swap(
  ui,
  '  add(hero, "small", p ?',
  "  if (!linked)",
  "hero.remove();showDesign(c);\n",
);
ui = ui.replace(
  'localStorage.removeItem("demo-state");',
  'localStorage.removeItem("demo-state");localStorage.removeItem("studio-choice");',
);
ui = read("picker.js") + "\n" + ui;
const html = read("../stage/index.html")
  .replace("Template mode", "Workers AI with standard fallback")
  .replace(
    "All messages and changes stay in\n        this simulation.",
    "Use fictional details. Your brief goes to Cloudflare Workers AI for a private preview.",
  )
  .replace(
    "</header>",
    '<form method="post" action="/exit"><button>Lock</button></form></header>',
  );
const css =
  read("../stage/stage.css") +
  read("picker.css") +
  "header form{margin:0} @media(max-width:500px){header{gap:4px}header strong{font-size:17px}header button{padding:7px}}";
console.log(
  "const files=" +
    JSON.stringify({
      "/classic": [
        html.replace("<footer>", '<footer><a href="/">Back to chat</a> · '),
        "text/html",
      ],
      "/": [read("chat.html"), "text/html"],
      "/chat.js": [read("chat.js"), "text/javascript"],
      "/chat.css": [read("chat.css"), "text/css"],
      "/app.js": [m + "\n" + ui, "text/javascript"],
      "/stage.css": [css, "text/css"],
    }) +
    ";\n" +
    read("gate.mjs"),
);
