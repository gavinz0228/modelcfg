import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey,isManaged } from '../safety/credentials.js';
import { normUrl, stripV1, state, PRESETS } from '../providers/index.js';
import { endpoints, route, isOfficialAnthropic, anonymousKey } from '../providers/protocols.js';

// Without a credential of its own, Claude Code sends the claude.ai login to ANTHROPIC_BASE_URL.
export const NO_KEY_TOKEN = 'modelcfg-no-key';
const HAIKU = 'ANTHROPIC_DEFAULT_HAIKU_MODEL';

export default {
  label: 'Claude Code',
  configPath: '~/.claude/settings.json',
  read() {
    const s = readJson(paths.claude[0]);
    if (!s) return null;
    const base = s.env?.ANTHROPIC_BASE_URL;
    const model = s.env?.ANTHROPIC_MODEL || s.model;
    if (!model && !base) return null;
    if (base) {
      const target = normUrl(stripV1(base));
      const hit = Object.entries(state.providers).find(([, v]) => {
        const url = endpoints(v).anthropic;
        return url && normUrl(stripV1(url)) === target;
      });
      return { provider: hit ? hit[0] : base, model: model || null };
    }
    return { provider: 'anthropic', model };
  },
  plan(pid, model, prov, info) {
    const fp = paths.claude[0];
    const s = readJson(fp) || {};
    s.model = model;
    const official = isOfficialAnthropic(prov);
    const base = route('claude', pid, prov).baseUrl;
    const current = normUrl(stripV1(s.env?.ANTHROPIC_BASE_URL || PRESETS.anthropic.baseUrl));

    // Never send an existing user credential to a different endpoint.
    for(const name of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN']){
      const old=s.env?.[name];
      if(!old)continue;
      const external=current!==normUrl(stripV1(base));
      const managed=isManaged(fp,['env',name],old) || old===NO_KEY_TOKEN ||
        (name==='ANTHROPIC_AUTH_TOKEN' && old==='anonymous');
      if(!managed && (external || (prov.key && old!==prov.key)))throw new Error('Existing Claude credentials conflict with the new endpoint');
      if(managed && (external || prov.key || name==='ANTHROPIC_AUTH_TOKEN'))delete s.env[name];
    }
    // A haiku mapping the user wrote stays; one we wrote follows the switch.
    const ownHaiku = s.env?.[HAIKU] !== undefined && isManaged(fp,['env',HAIKU],s.env[HAIKU]);
    if (!official) {
      s.env = { ...(s.env || {}), ANTHROPIC_BASE_URL: base, ANTHROPIC_MODEL: model };
      // Claude Code runs background tasks on the haiku model, which other endpoints lack.
      if (s.env[HAIKU] === undefined || ownHaiku) {
        s.env[HAIKU] = model;
        ownKey('',fp,['env',HAIKU],model);
      }
      if (prov.key) {
        s.env.ANTHROPIC_AUTH_TOKEN=prov.key;
        ownKey(pid,fp,['env','ANTHROPIC_AUTH_TOKEN'],prov.key);
      } else if (!s.env.ANTHROPIC_AUTH_TOKEN && !s.env.ANTHROPIC_API_KEY) {
        s.env.ANTHROPIC_AUTH_TOKEN=anonymousKey(prov) || NO_KEY_TOKEN;
      }
    } else if (s.env) {
      delete s.env.ANTHROPIC_BASE_URL;
      delete s.env.ANTHROPIC_MODEL;
      if (ownHaiku) {
        delete s.env[HAIKU];
        ownKey('',fp,['env',HAIKU],null);
      }
      if (Object.keys(s.env).length === 0) delete s.env;
    }
    if(official && prov.key) {
      s.env??={};s.env.ANTHROPIC_API_KEY=prov.key;
      ownKey(pid,fp,['env','ANTHROPIC_API_KEY'],prov.key);
    }
    writeJson(fp, s);
    return official
      ? 'settings.json updated'
      : 'settings.json updated (' + base + ')';
  },
};
