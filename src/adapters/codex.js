import { paths } from '../compatibility/detect.js';
import { stage, readText } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { route } from '../providers/protocols.js';
import { isCodexBuiltin,readCodexConfig, updateCodexToml } from './formats.js';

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
    route('codex',pid,prov);
    const next=updateCodexToml(raw,pid,model,prov);
    const fields=['model','model_provider'];
    if(!isCodexBuiltin(pid))fields.push('model_providers.'+pid);
    stage(fp,next,fields);
    if(prov.key) ownKey(pid,fp,['model_providers',pid,'http_headers','Authorization'],'Bearer '+prov.key);
    return 'config.toml updated';
  },
};
