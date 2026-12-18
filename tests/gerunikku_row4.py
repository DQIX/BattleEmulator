"""Run with: python3 tests/gerunikku_row4.py <Release gerunikku executable>"""

import subprocess
import sys


def run(*args):
    output = subprocess.check_output([sys.argv[1], *args], text=True)
    lines = output.splitlines()
    summary = next(line for line in lines if line.startswith('GERUNIKKU_SEARCH '))
    assert 'verified=1' in summary and 'replayFailures=0' in summary, summary
    return lines


# debug.h DEBUG3, without CLI search flags: one move, numbered visible rows.
native = subprocess.check_output([sys.argv[1]], text=True, encoding='utf-8')
assert native.count('共通手:') == 1
assert '├── [1]' in native and '└── [2]' in native and 'observations[0]' in native
assert 'packed=' not in native and 'cameraActor=' not in native
assert native == subprocess.check_output([sys.argv[1]], text=True, encoding='utf-8')

# Two independent scratch consumers, but only one user check this turn.
mirror = run('--debug2', '0x3ebb94', '31')
assert sum(line.startswith('DEBUG_CAMERA_CANDIDATE ') for line in mirror) == 4
assert 'CAMERA_BOUNDARY turn=1 beforePosition=1 recheck=1' in mirror
assert 'GENE' in mirror and 'raw' in mirror
assert any('cameraTurns=1 ' in line for line in mirror)

# A merge after the read does not turn an assumption into an observation.
merged = run('--debug2', '1', '72:3')
assert sum(line.startswith('DEBUG_CAMERA_CANDIDATE ') for line in merged) == 1
assert 'CAMERA_BOUNDARY turn=1 beforePosition=1 recheck=1' in merged

# No consumer on turn 1. Stop at the first of two subsequent checks.
later = run('--debug2', '10', '72:1', '31', '62')
assert 'CAMERA_BOUNDARY turn=2 beforePosition=63 recheck=1' in later
assert 'GENE 72:1' in later and 'raw, 8264' in later
assert any('cameraTurns=2 ' in line for line in later)
assert not any(line.startswith(('NEXT_INPUT ', 'SEARCH_COMMAND ')) for line in later)

# The planner may look ahead, but it must not publish the conditional suffix.
plan = run('--debug3', '0x3ebb94', '1500')
assert 'observationRequests=1' in plan
assert 'GENE' in plan and 'raw' in plan
assert not any(line.startswith('SEARCH_COMMAND ') for line in plan)
inputs = [line for line in plan if line.startswith('NEXT_INPUT ')]
assert len(inputs) == 1 and 'turn=1 ' in inputs[0] and 'observeBeforeContinuing=1' in inputs[0]
assert int(inputs[0].split('packed=')[1].split()[0]) < (1 << 16)

# Only DEBUG3 can pin a packed choice. Pinning one must not confirm later turns.
options = [line for line in plan if line.startswith('DEBUG3_OPTION ')]
assert 1 <= len(options) <= 8 and sum('selected=1' in line for line in options) == 1
packed = next(line.split()[1:] for line in plan if line.startswith('DEBUG3_GENE '))
replay = run('--debug3', '0x3ebb94', '0', *packed)
assert 'observationRequests=0' in replay
assert any('win=1 ' in line for line in replay)
assert any(line.startswith('DEBUG3_BRANCH turn=1 fixed=1 ') for line in replay)
assert not any(line.startswith('CAMERA_BOUNDARY ') for line in replay)
partial = run('--debug3', '10', '0', '8264', '65567', '62')
assert 'CAMERA_BOUNDARY turn=3 beforePosition=121 recheck=1' in partial
assert 'observationRequests=1' in partial
assert 'raw, 8264, 65567' in partial
normal = run('--search', '0x3ebb94', '0', *packed)
assert 'CAMERA_BOUNDARY turn=1 beforePosition=1 recheck=1' in normal
assert not any(line.startswith('DEBUG3_') for line in normal)

# A zero-check win is available; don't stop merely because a setup ran.
clear = run('--debug3', '20', '1500')
assert 'observationRequests=0' in clear
assert not any(line.startswith(('CAMERA_BOUNDARY ', 'NEXT_INPUT ')) for line in clear)
assert any(line.startswith('SEARCH_COMMAND ') for line in clear)
