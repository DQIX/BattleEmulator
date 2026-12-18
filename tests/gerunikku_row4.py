"""Run with: python3 tests/gerunikku_row4.py <DEBUG3 executable> [DEBUG2 executable]"""

import re
import subprocess
import sys


def run(*args):
    output = subprocess.check_output([sys.argv[1], *args], text=True)
    lines = output.splitlines()
    summary = next(line for line in lines if line.startswith('GERUNIKKU_SEARCH '))
    assert 'verified=1' in summary and 'replayFailures=0' in summary, summary
    return lines


# The built-in observations can lead to another prompt or a fully resolved
# suffix. In the latter case DEBUG3 must print the remaining turns to victory.
native = subprocess.check_output([sys.argv[1]], text=True, encoding='utf-8')
prompt = re.search(r'observations\[\d+\] = 1\.\.(\d+)', native)
if prompt:
    assert native.count('共通手:') == 1 and int(prompt[1]) >= 2, native
    assert '├── [1]' in native and f'└── [{prompt[1]}]' in native
else:
    assert '共通手:' not in native and 'observations[' not in native, native
    turns = [int(t) for t in re.findall(r'^(\d+) +\S', native, re.MULTILINE)]
    assert turns and turns == list(range(turns[0], turns[-1] + 1)), native
    assert f'// turns={turns[-1]} ' in native, native
assert 'packed=' not in native and 'cameraActor=' not in native
performance = re.fullmatch(
    r'Searcher: Turn Consumed: (\d+) \([\d.]+ mann\), elapsed time: ([\d.]+) ms, Performance: ([\d.]+) mann turns/s',
    native.splitlines()[-1])
assert performance, native
turns, ms, speed = map(float, performance.groups())
assert turns > 0 and ms > 0 and abs(speed - turns / (10 * ms)) < 0.01
# Only the timing and throughput may vary across identical DEBUG3 runs.
repeat = subprocess.check_output([sys.argv[1]], text=True, encoding='utf-8')
assert native.split('elapsed time:')[0] == repeat.split('elapsed time:')[0]

# DEBUG3 emits the full search path as two pasteable DEBUG2 declarations.
ids = re.search(r'constexpr uint64_t time1 = (0x[0-9a-f]+);\n'
                r'constexpr int32_t gene1\[350\] = \{([0-9, ]+), -1\};\n'
                r'// (turns=(\d+) rngPosition=\d+ HP=\d+ win=1)', native)
assert ids, native
commands = ids[2].split(', ')
assert len(commands) == int(ids[4]) and any(int(command) >> 16 for command in commands)
if len(sys.argv) > 2:
    direct = subprocess.check_output([sys.argv[2]], text=True, encoding='utf-8')
    assert direct.splitlines()[-1] == 'DEBUG2 ' + ids[3], direct
    assert len(re.findall(r'^\d+ +\S', direct, re.MULTILINE)) == len(commands)
    assert 'Searcher:' not in direct and 'observations[' not in direct

# Turn 2: the middle attack rolls zero at RNG 145, breaking the combo.
# The last attack at RNG 157 deals 9, with no 1.2x bonus.
broken_combo = run('--debug3', '0x76397e2', '0', '65567', '131134')
assert any('rngPosition=168 hp=246,402,1854,402 ' in line for line in broken_combo), broken_combo

# Merami before hero completion: the sole unresolved consumer used to be C2.
# Reject its nonzero hypothesis before enumerating camera candidates.
pending = run('--debug2', '33', '31')
assert 'raw, 31' in pending
assert not any(line.startswith('CAMERA_BOUNDARY ') for line in pending)
assert any('cameraReplays=1 ' in line and 'cameraTurns=0 ' in line
           and 'rngPosition=78 ' in line for line in pending), pending

# A pre-hero constraint must not pin C2 for the rest of the turn. The
# 0x075ca5f0 movie goes through both phases on T2, with #161 consumed.
mixed = run('--debug3', '0x075ca5f0', '0', '65567', '62')
assert 'CAMERA_BOUNDARY turn=2 beforePosition=82 recheck=1' in mixed, mixed
assert any('rngPosition=162 hp=286 ' in line for line in mixed), mixed

# geru.dsm, C-table #325 and #553 are tracking only, not free camera.
# Check the intermediate positions too: a later draw can hide an earlier error.
movie = ['65567', '65598', '65586', '65598', '65574', '65598', '8264', '24648']
for turn, position in enumerate([82, 162, 247, 326, 410, 486, 554, 610], 1):
    lines = run('--debug3', '0x075ca5f0', '0', *movie[:turn])
    assert any(line.startswith('GERUNIKKU_SEARCH ') and f'rngPosition={position} ' in line
               for line in lines), (turn, lines)
assert any('hp=89,0,1854,399 mp=134 ' in line for line in lines), lines
assert any(re.match(r'^8 +\?Zaraki +B +Bagima +Merami +Kabuff +0 +21 +51 ', line)
           for line in lines), lines

# geru2.dsm: T8 uses #610 for the strike, #631 for A's Kabuff recovery,
# then #633 for Merami. A KO must not roll the victim's HP-threshold rage.
movie2 = ['65567', '65598', '65569', '65598', '65586', '65586', '65574', '90157', '73753']
for turn, position in enumerate([75, 154, 237, 325, 405, 495, 586, 660, 732], 1):
    lines = run('--debug3', '0x075c1d2d', '0', *movie2[:turn])
    summary = next(line for line in lines if line.startswith('GERUNIKKU_SEARCH '))
    assert f'rngPosition={position} ' in summary, (turn, lines)
    if turn == 8:
        assert 'hp=119,402,1854,0 mp=146 ' in summary, lines
        assert any(re.match(r'^8 +Issenn Thrust +B +Whipping Boy +Merami +magic mirror +780 +0 +0 +0 ', line)
                   for line in lines), lines
assert 'hp=42,332,1854,0 mp=146 ' in summary, lines
assert any(re.match(r'^9 +Attack +A +Bagima +Merami +Attack +70 +25 +52 +0 ', line)
           for line in lines), lines

# Hero first: two independent scratch consumers, but only one user check this turn.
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

# In CLI search, only --debug3 pins choices. Pinning one must not confirm later turns.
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
