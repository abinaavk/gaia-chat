import base64
import io
import json
import sqlite3
import time
from PIL import Image

H = {'X-Request': 'Gaia'}


def new(c):
    return c.post('/api/chats', json={'model': 'test:3b'}, headers=H).json['id']


def gen(c, cid, b):
    r = c.post('/api/chats/' + cid + '/generate', json=b, headers=H)
    assert r.status_code == 202, r.json
    ev = c.get('/api/jobs/' + r.json['job'] + '/events')
    assert ev.headers['X-Accel-Buffering'] == 'no'
    return [json.loads(l) for l in ev.data.splitlines()]


def test_auth_and_csrf(rig):
    _, c, _ = rig
    assert c.get('/api/chats').status_code == 401
    assert c.post('/api/login', json={'password': 'x'}).status_code == 403
    assert c.post('/api/login', json={'password': 'x'}, headers={**H, 'Origin': 'https://evil.example'}).status_code == 403
    r = c.post('/api/login', json={'password': 'test-password-long'}, headers=H)
    assert 'HttpOnly' in r.headers['Set-Cookie']
    assert 'SameSite=Strict' in r.headers['Set-Cookie']
    assert c.post('/api/chats', json={}).status_code == 403


def test_persistent_login_limit(rig):
    _, c, _ = rig
    for _ in range(5):
        assert c.post('/api/login', json={'password': 'wrong'}, headers=H).status_code == 401
    assert c.post('/api/login', json={'password': 'test-password-long'}, headers=H).status_code == 429


def test_password_rotation_invalidates_sessions(signed):
    app, c, _ = signed
    with sqlite3.connect(app.config['DB']) as db:
        db.execute("UPDATE settings SET value='new-version' WHERE key='auth_version'")
    assert c.get('/api/chats').status_code == 401


def test_stream_counts_regenerate_and_edit_branches(signed):
    _, c, state = signed
    cid = new(c)
    ev = gen(c, cid, dict(content='First idea'))
    assert ''.join(v['content'] for v in ev if v['type'] == 'token') == 'Hello world.'
    data = c.get('/api/chats/' + cid).json
    assert data['prompt_tokens'] == 42
    assert data['used_tokens'] == 45
    assert data['messages'][1]['tokens'] == 3
    first = data['messages'][0]['id']
    original = data['leaf']
    gen(c, cid, dict(regenerate=first))
    data = c.get('/api/chats/' + cid).json
    assert len(data['branches']) == 2
    gen(c, cid, dict(content='A different first idea', parent_id=None))
    data = c.get('/api/chats/' + cid).json
    assert data['messages'][0]['content'] == 'A different first idea'
    assert len(data['branches']) == 3
    r = c.patch('/api/chats/' + cid, json={'leaf': original}, headers=H)
    assert r.json['messages'][0]['content'] == 'First idea'
    assert c.delete('/api/chats/' + cid, headers=H).status_code == 200


def test_cancel_closes_upstream_before_a_token(signed):
    app, c, state = signed
    cid = new(c)
    state['slow'] = True
    r = c.post('/api/chats/' + cid + '/generate', json={'content': 'wait'}, headers=H)
    jid = r.json['job']
    for _ in range(100):
        if app.extensions['jobs'][jid].sock:
            break
        time.sleep(.01)
    assert c.post('/api/jobs/' + jid + '/cancel', json={}, headers=H).status_code == 200
    assert state['cancelled'].wait(2), 'Upstream socket was not closed promptly'
    ev = c.get('/api/jobs/' + jid + '/events').data
    assert b'stopped' in ev
    assert c.get('/api/chats/' + cid).json['messages'][-1]['status'] == 'stopped'


def test_import_roundtrip_additive_and_auth_not_exported(signed):
    _, c, _ = signed
    cid = new(c)
    gen(c, cid, {'content': 'Hello'})
    v = c.get('/api/export').json
    assert 'settings' not in v
    assert len(v['messages']) == 2
    r = c.post('/api/import', json=v, headers=H)
    assert r.status_code == 200, r.json
    assert len(c.get('/api/chats').json) == 2
    ids = [m['id'] for m in c.get('/api/export').json['messages']]
    assert len(set(ids)) == 4


def test_import_rejects_cycles_without_partial_commit(signed):
    _, c, _ = signed
    v = {'version': 1, 'chats': [{'id': 'a', 'title': 'Bad'}], 'messages': [{'id': 'm', 'chat_id': 'a', 'role': 'user', 'content': 'bad', 'parent_id': 'm'}], 'attachments': []}
    assert c.post('/api/import', json=v, headers=H).status_code == 400
    assert c.get('/api/chats').json == []


def test_images_validated_stored_and_forwarded(signed):
    app, c, state = signed
    cid = new(c)
    out = io.BytesIO()
    Image.new('RGB', (2000, 500), 'red').save(out, 'PNG')
    data = base64.b64encode(out.getvalue()).decode()
    gen(c, cid, {'content': 'Look at this', 'images': [{'name': 'photo.png', 'data': data}]})
    ms = c.get('/api/chats/' + cid).json['messages']
    aid = ms[0]['attachments'][0]['id']
    bs = c.get('/api/attachments/' + aid).data
    assert Image.open(io.BytesIO(bs)).width == 1568
    sent = next(b for path, b in state['requests'] if path == '/api/chat' and b.get('stream'))
    assert len(sent['messages'][0]['images']) == 1
    assert c.get('/api/export').json['attachments'][0]['data']
    c.post('/api/logout', json={}, headers=H)
    assert c.get('/api/attachments/' + aid).status_code == 401


def test_nonvision_and_invalid_image_rejected(signed):
    _, c, state = signed
    cid = new(c)
    state['vision'] = False
    r = c.post('/api/chats/' + cid + '/generate', json={'content': 'look', 'images': [{'name': 'bad', 'data': 'invalid'}]}, headers=H)
    assert r.status_code == 400
    assert 'vision' in r.json['error']
    state['vision'] = True
    r = c.post('/api/chats/' + cid + '/generate', json={'content': 'look', 'images': [{'name': 'bad', 'data': 'invalid'}]}, headers=H)
    assert r.status_code == 400
    assert c.get('/api/chats/' + cid).json['messages'] == []


def test_model_delete_handles_empty_ollama_response(signed):
    _, c, _ = signed
    r = c.delete('/api/models', json={'name': 'test:3b'}, headers=H)
    assert r.status_code == 200, r.json


def test_catalog_fit_and_pull(signed):
    _, c, _ = signed
    cat = c.get('/api/catalog').json
    assert all('reason' in m['fit'] for m in cat['models'])
    r = c.post('/api/models/pull', json={'name': cat['models'][0]['name']}, headers=H)
    assert r.status_code == 202
    ev = c.get('/api/jobs/' + r.json['job'] + '/events').data
    assert b'progress' in ev
    assert b'success' in ev


def test_trimming_marks_history_but_keeps_saved_messages(signed):
    _, c, state = signed
    cid = new(c)
    c.patch('/api/chats/' + cid, json={'num_ctx': 1024, 'system': 'Be concise.'}, headers=H)
    gen(c, cid, {'content': 'a' * 2200})
    gen(c, cid, {'content': 'b' * 2200})
    data = c.get('/api/chats/' + cid).json
    assert len(data['messages']) == 4
    assert [m['trimmed'] for m in data['messages']] == [1, 1, 0, 0]
    reqs = [b for path, b in state['requests'] if path == '/api/chat' and b.get('stream')]
    assert reqs[-1]['messages'][0] == {'role': 'system', 'content': 'Be concise.'}
    assert reqs[-1]['messages'][1]['content'] == 'b' * 2200
    assert len(reqs[-1]['messages']) == 2


def test_oversized_latest_turn_is_not_persisted(signed):
    _, c, _ = signed
    cid = new(c)
    c.patch('/api/chats/' + cid, json={'num_ctx': 1024}, headers=H)
    r = c.post('/api/chats/' + cid + '/generate', json={'content': 'x' * 4000}, headers=H)
    assert r.status_code == 400
    assert c.get('/api/chats/' + cid).json['messages'] == []


def test_malformed_import_does_not_return_server_error(signed):
    _, c, _ = signed
    v = {'version': 1, 'chats': [{}], 'messages': [], 'attachments': []}
    assert c.post('/api/import', json=v, headers=H).status_code == 400
    assert c.get('/api/chats').json == []


def test_pull_disk_preflight(signed, monkeypatch):
    _, c, state = signed
    from types import SimpleNamespace
    monkeypatch.setattr('app.shutil.disk_usage', lambda _: SimpleNamespace(free=1000))
    r = c.post('/api/models/pull', json={'name': 'llama3.2:3b'}, headers=H)
    assert r.status_code == 400
    assert 'disk space' in r.json['error']
    assert state['requests'] == []


def test_pull_cancel_closes_upstream(signed):
    app, c, state = signed
    state['slow'] = True
    r = c.post('/api/models/pull', json={'name': 'llama3.2:3b'}, headers=H)
    jid = r.json['job']
    for _ in range(100):
        if app.extensions['jobs'][jid].sock:
            break
        time.sleep(.01)
    c.post('/api/jobs/' + jid + '/cancel', json={}, headers=H)
    assert state['cancelled'].wait(2)
    assert b'"stopped": true' in c.get('/api/jobs/' + jid + '/events').data


def test_active_chat_is_guarded_until_worker_stops(signed):
    app, c, state = signed
    state['slow'] = True
    cid = new(c)
    r = c.post('/api/chats/' + cid + '/generate', json={'content': 'wait'}, headers=H)
    jid = r.json['job']
    assert c.delete('/api/chats/' + cid, headers=H).status_code == 409
    assert c.post('/api/chats/' + cid + '/generate', json={'content': 'other'}, headers=H).status_code == 409
    c.post('/api/jobs/' + jid + '/cancel', json={}, headers=H)
    c.get('/api/jobs/' + jid + '/events').data
    assert c.delete('/api/chats/' + cid, headers=H).status_code == 200


def test_https_reverse_proxy_scheme_is_explicitly_trusted(tmp_path):
    from app import create_app
    app = create_app({'TESTING': True, 'DATA': tmp_path, 'TRUST_PROXY': True})
    c = app.test_client()
    # No password is configured, but a same-origin HTTPS request must pass the
    # write-origin guard instead of being mistaken for a cross-origin request.
    r = c.post('/api/login', json={'password': 'x'}, headers={**H, 'Host': 'gaia.example', 'Origin': 'https://gaia.example', 'X-Forwarded-Proto': 'https'})
    assert r.status_code == 503
    r = c.post('/api/login', json={'password': 'x'}, headers={**H, 'Host': 'gaia.example', 'Origin': 'https://other.example', 'X-Forwarded-Proto': 'https'})
    assert r.status_code == 403
