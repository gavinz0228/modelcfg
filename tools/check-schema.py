"""Validate disposable CI fixtures against the exact upstream release tag."""
import json
from pathlib import Path
import sys
import tomllib
from urllib.request import urlopen

import jsonschema

agent, version = sys.argv[1:]
home = Path.home()
if agent == 'codex':
    targets = [('openai/codex/rust-v' + version + '/codex-rs/core/config.schema.json',
                home / '.codex/config.toml')]
elif agent == 'pi':
    targets = [('earendil-works/pi/v' + version + '/packages/coding-agent/schemas/' + name + '.schema.json',
                home / '.pi/agent' / (name + '.json')) for name in ('settings', 'models')]
else:
    raise ValueError(agent)

for remote, config in targets:
    with urlopen('https://raw.githubusercontent.com/' + remote, timeout=30) as response:
        schema = json.load(response)
    text = config.read_text(encoding='utf8')
    data = tomllib.loads(text) if config.suffix == '.toml' else json.loads(text)
    jsonschema.validate(data, schema)
    print('Schema verified', remote)
