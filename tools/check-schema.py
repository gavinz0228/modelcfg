"""Validate disposable CI fixtures against the exact upstream release tag."""
import json
import os
import time
from urllib.error import HTTPError, URLError
from pathlib import Path
import sys
import tomllib
from urllib.request import urlopen

import jsonschema

agent, version = sys.argv[1:3]
home = Path.home()
if agent == 'codex':
    targets = [('openai/codex/rust-v' + version + '/codex-rs/core/config.schema.json',
                home / '.codex/config.toml')]
elif agent == 'pi':
    targets = [('earendil-works/pi/v' + version + '/packages/coding-agent/schemas/' + name + '.schema.json',
                home / '.pi/agent' / (name + '.json')) for name in ('settings', 'models')]
else:
    raise ValueError(agent)

def download(remote):
    for attempt in range(4):
        try:
            with urlopen('https://raw.githubusercontent.com/' + remote, timeout=15) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504) or attempt == 3:
                raise
        except (URLError, TimeoutError, ConnectionError):
            if attempt == 3:
                raise
        time.sleep(2 ** attempt)


for remote, config in targets:
    cache = Path(os.environ.get('RUNNER_TEMP', '/tmp')) / (agent + '-' + version + '-' + config.name + '.schema')
    if '--download' in sys.argv:
        cache.write_text(json.dumps(download(remote)), encoding='utf8')
        continue
    schema = json.loads(cache.read_text(encoding='utf8')) if os.getenv('USE_CACHED_SCHEMA') else download(remote)
    text = config.read_text(encoding='utf8')
    data = tomllib.loads(text) if config.suffix == '.toml' else json.loads(text)
    jsonschema.validate(data, schema)
    print('Schema verified', remote)
