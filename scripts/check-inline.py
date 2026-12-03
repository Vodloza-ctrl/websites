from html.parser import HTMLParser
from pathlib import Path
from subprocess import run

class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.script_type = None
        self.scripts = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == 'script' and 'src' not in attributes:
            script_type = attributes.get('type', '')
            if script_type in ('', 'text/javascript', 'application/javascript', 'module'):
                self.script_type = 'module' if script_type == 'module' else 'commonjs'

    def handle_data(self, data):
        if self.script_type and data.strip():
            self.scripts.append((self.getpos()[0], self.script_type, data))

    def handle_endtag(self, tag):
        if tag == 'script':
            self.script_type = None

for path in Path('.').rglob('*.html'):
    parser = Scripts()
    parser.feed(path.read_text())
    for line, mode, script in parser.scripts:
        result = run(['node', '--input-type=' + mode, '--check'], input=script, text=True, capture_output=True)
        if result.returncode:
            raise SystemExit(f'{path}:{line}\n{result.stderr}')
