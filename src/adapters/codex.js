import { paths } from '../compatibility/detect.js';
import { stage, readText } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { readCodexConfig, updateCodexToml } from './formats.js';

export default {
  label: 'Codex CLI',
  configPath: '~/.codex/config.toml',
  read() {
    const raw=readText(paths.codex[0]);
    return raw===null ? null : readCodexConfig(raw);
  },
  plan(pid, model, prov, info) {
    const fp = paths.codex[0];
    const raw = readText(fp)??'';
    stage(fp, updateCodexToml(raw, pid, model, prov),['model','model_provider','model_providers.'+pid]);
    if(prov.key) ownKey(pid,fp,['model_providers',pid,'http_headers','Authorization'],'Bearer '+prov.key);
    return 'config.toml updated';
  },
};
