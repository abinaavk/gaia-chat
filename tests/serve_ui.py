"""Ephemeral browser QA harness. Never used by app.py or a production install."""
import json
import sqlite3
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from werkzeug.security import generate_password_hash
from waitress import serve
from app import create_app

names = ['llama3.2:3b', 'gemma3:4b']


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def reply(self, obj):
        raw = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.reply(dict(models=[dict(name=n, size=2_000_000_000, details=dict(parameter_size='4B' if 'gemma' in n else '3B', quantization_level='Q4_K_M')) for n in names]))

    def do_DELETE(self):
        b = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if b['model'] in names:
            names.remove(b['model'])
        self.reply({})

    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/api/show':
            self.reply(dict(capabilities=['completion', 'vision'] if 'gemma' in b['model'] else ['completion']))
            return
        if not b.get('stream'):
            self.reply(dict(message=dict(content='A garden of small ideas')))
            return
        self.send_response(200)
        self.send_header('Content-Type', 'application/x-ndjson')
        self.send_header('Connection', 'close')
        self.end_headers()
        try:
            if self.path == '/api/pull':
                for n in range(0, 101, 10):
                    self.wfile.write((json.dumps(dict(status='pulling model layer', total=100, completed=n)) + '\n').encode())
                    self.wfile.flush()
                    time.sleep(.15)
                if b['model'] not in names:
                    names.append(b['model'])
                self.wfile.write(b'{"status":"success"}\n')
            else:
                if 'failure test' in b['messages'][-1]['content']:
                    self.wfile.write(b'{"message":{"content":"A partial response."}}\n')
                    self.wfile.flush()
                    time.sleep(1)
                    self.wfile.write(b'{"error":"Model needs 6 GB memory; only 2 GB is available. Choose a smaller model."}\n')
                    self.wfile.flush()
                    self.close_connection = True
                    return
                if 'background test' in b['messages'][-1]['content']:
                    time.sleep(3)
                if 'slow test' in b['messages'][-1]['content']:
                    time.sleep(10)
                s = "Small steps make room for meaningful progress. Here’s a place to start.\n\n### A little structure\n\n| Idea | First step |\n| --- | --- |\n| A kitchen garden | Plant a pot of basil |\n| A daily sketch | Draw one small thing |\n\nTry a tiny bit of code:\n\n```python\nfor idea in ideas:\n    print(idea)\n```\n\nAnd a little math: $E = mc^2$.\n\nWhat would you like to explore first?"
                for i in range(0, len(s), 18):
                    self.wfile.write((json.dumps(dict(message=dict(content=s[i:i+18]))) + '\n').encode())
                    self.wfile.flush()
                    time.sleep(.025)
                self.wfile.write(b'{"done":true,"prompt_eval_count":120,"eval_count":95}\n')
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True


server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with tempfile.TemporaryDirectory(prefix='gaia-ui-') as d:
    app = create_app(dict(DATA=d, OLLAMA='http://127.0.0.1:' + str(server.server_port)))
    with sqlite3.connect(app.config['DB']) as db:
        db.execute("INSERT INTO settings VALUES('password',?)", (generate_password_hash('test-password-long'),))
        db.execute("INSERT INTO settings VALUES('auth_version','ui-test')")
    serve(app, host='127.0.0.1', port=8088, threads=12)
