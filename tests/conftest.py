"""A real HTTP fake verifies NDJSON framing and TCP cancellation, without weights."""
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import pytest
from werkzeug.security import generate_password_hash
from app import create_app


@pytest.fixture
def rig(tmp_path):
    state = dict(requests=[], delay=0, error=None, malformed=False, truncated=False, slow=False, cancelled=threading.Event(), vision=True)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *args):
            pass

        def reply(self, obj):
            bs = json.dumps(obj).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(bs)))
            self.end_headers()
            self.wfile.write(bs)

        def do_GET(self):
            self.reply(dict(models=[dict(name='test:3b', size=1000, details=dict(parameter_size='3B', quantization_level='Q4_K_M'))]))

        def do_DELETE(self):
            self.send_response(200)
            self.send_header('Content-Length', '0')
            self.end_headers()

        def do_POST(self):
            b = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            state['requests'].append((self.path, b))
            if self.path == '/api/show':
                self.reply(dict(capabilities=['completion', 'vision'] if state['vision'] else ['completion']))
                return
            if not b.get('stream'):
                self.reply(dict(message=dict(content='A title for ideas')))
                return
            self.send_response(200)
            self.send_header('Content-Type', 'application/x-ndjson')
            self.send_header('Connection', 'close')
            self.end_headers()
            if state['slow']:
                # No token arrives. Cancellation must close upstream rather than
                # waiting for the worker's next successful readline.
                try:
                    self.connection.settimeout(5)
                    self.connection.recv(1)
                except OSError:
                    pass
                state['cancelled'].set()
                return
            if self.path == '/api/pull':
                events = [dict(status='pulling layer', total=100, completed=30), dict(status='success')]
            else:
                events = [dict(message=dict(content='Hello ')), dict(message=dict(content='world.')), dict(done=True, prompt_eval_count=42, eval_count=3)]
            if self.path == '/api/chat':
                if state['error']:
                    events = events[:1] + [dict(error=state['error'])]
                elif state['truncated']:
                    events = events[:1]
            for v in events:
                time.sleep(state['delay'])
                if state['malformed']:
                    self.wfile.write(b'not-json\n')
                    self.wfile.flush()
                    break
                self.wfile.write((json.dumps(v) + '\n').encode())
                self.wfile.flush()
            self.close_connection = True

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    app = create_app(dict(TESTING=True, DATA=tmp_path, OLLAMA='http://127.0.0.1:' + str(server.server_port)))
    import sqlite3
    with sqlite3.connect(app.config['DB']) as db:
        db.execute("INSERT INTO settings VALUES('password',?)", (generate_password_hash('test-password-long'),))
        db.execute("INSERT INTO settings VALUES('auth_version','test-version')")
    client = app.test_client()
    yield app, client, state
    for j in app.extensions['jobs'].values():
        j.cancel()
    server.shutdown()
    server.server_close()


@pytest.fixture
def signed(rig):
    app, client, state = rig
    r = client.post('/api/login', json=dict(password='test-password-long'), headers={'X-Request': 'Gaia'})
    assert r.status_code == 200
    return app, client, state
