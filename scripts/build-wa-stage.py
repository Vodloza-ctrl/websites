"""Bundle isolated staging entries. stdout is the module, never credentials."""
import sys, json, re, pathlib
root=pathlib.Path(__file__).resolve().parents[1]
api=root/'api'
target=sys.argv[1]
src=(api/('websites-cozw-'+('auth' if target=='api' else target)+'.js')).read_text()
if target in ['api','render']:
    src=src.replace('export default {','const platformWorker = {',1)
    if target=='render':
        ids=re.findall(r'id: "([a-z-]+)"',(api/'websites-cozw-ai.js').read_text().split('const TEMPLATE_CATALOGUE = [')[1].split('];')[0])
        def template(name):
            d=root/'templates'/name
            return dict(html=(d/'index.html').read_text(),config=json.loads((d/'config.json').read_text()))
        src+='\nconst stageTemplates='+json.dumps({i:template(i) for i in ids},ensure_ascii=False)+';\n'
        src=src.replace('async function getTemplate(templateId, env) {','async function getTemplate(templateId, env) { return stageTemplates[templateId] || stageTemplates["bold-retail"];')
    src+='\n'+(api/'wa-stage'/(target+'.js')).read_text()
print(src)
