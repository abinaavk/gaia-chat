import pytest
from core import trim, fit, tokens


def msg(i, role, n):
    return dict(id=str(i), role=role, content='x' * n * 4, tokens=n)


def test_trim_keeps_system_and_latest_whole_turns():
    ms = [msg(1, 'user', 100), msg(2, 'assistant', 100), msg(3, 'user', 100), msg(4, 'assistant', 100), msg(5, 'user', 100)]
    kept, dropped, used = trim(ms, 'System prompt', 650, reserve=150)
    assert [m['id'] for m in kept] == ['3', '4', '5']
    assert dropped == ['1', '2']
    assert used + 150 <= 650


def test_trim_does_not_orphan_assistant():
    ms = [msg(1, 'user', 160), msg(2, 'assistant', 80), msg(3, 'user', 70)]
    kept, dropped, _ = trim(ms, '', 400, reserve=150)
    assert [m['id'] for m in kept] == ['3']
    assert dropped == ['1', '2']


def test_trim_preserves_original_history():
    ms = [msg(1, 'user', 300), msg(2, 'assistant', 100), msg(3, 'user', 20)]
    trim(ms, '', 500, reserve=100)
    assert len(ms) == 3
    assert ms[0]['content'] == 'x' * 1200


def test_trim_rejects_oversized_latest_turn_or_system():
    with pytest.raises(ValueError, match='context budget'):
        trim([msg(1, 'user', 1000)], 'system', 1024)
    with pytest.raises(ValueError):
        trim([msg(1, 'user', 10)], 'x' * 4000, 1024)


def test_images_consume_preflight_budget():
    ms = [msg(1, 'user', 20)]
    ms[0]['images'] = ['image']
    with pytest.raises(ValueError):
        trim(ms, '', 1024)


def test_empty_history():
    assert trim([], 'system', 1024) == ([], [], 0)


def test_unicode_estimate_is_conservative():
    assert tokens('界' * 100) == 75
    assert tokens('') == 1


@pytest.mark.parametrize('dev,label', [
    ({'ram_free_gb': 3, 'cores': 8}, 'Too large'),
    ({'ram_free_gb': 12, 'cores': 8}, 'Runs slowly'),
    ({'ram_free_gb': 12, 'vram_free_gb': 8, 'cores': 8}, 'Runs great'),
])
def test_device_fit(dev, label):
    m = dict(params_b=7, min_ram_gb=7, min_vram_gb=6)
    r = fit(m, dev)
    assert r['label'] == label
    assert r['reason']


def test_small_cpu_model_is_good_fit():
    assert fit(dict(params_b=3, min_ram_gb=4), dict(ram_free_gb=6, cores=4))['rank'] == 0


def test_free_capacity_not_total_capacity():
    r = fit(dict(params_b=7, min_ram_gb=7), dict(ram_total_gb=64, ram_free_gb=4, cores=16))
    assert r['label'] == 'Too large'
    assert '4.0 GB' in r['reason']
