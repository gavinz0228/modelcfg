import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey,isManaged } from '../safety/credentials.js';
import { normUrl, stripV1, state, PRESETS } from '../providers/index.js';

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
      const hit = Object.entries(state.providers).find(([, v]) => normUrl(stripV1(v.baseUrl)) === target);
      return { provider: hit ? hit[0] : base, model: model || null };
    }
    return { provider: 'anthropic', model };
  },
  plan(pid, model, prov, info) {
    const fp = paths.claude[0];
    const s = readJson(fp) || {};
    s.model = model;
    const isOfficialAnthropic = normUrl(stripV1(prov.baseUrl)) === normUrl(stripV1(PRESETS.anthropic.baseUrl));

    // Never send an existing user credential to a different endpoint.
    for(const name of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN']){
      const old=s.env?.[name];
      if(!old)continue;
      const external=normUrl(stripV1(s.env.ANTHROPIC_BASE_URL||PRESETS.anthropic.baseUrl))!==normUrl(stripV1(prov.baseUrl));
      const managed=isManaged(fp,['env',name],old);
      if(!managed && (external || (prov.key && old!==prov.key)))throw new Error('Existing Claude credentials conflict with the new endpoint');
      if(managed && (external || prov.key || name==='ANTHROPIC_AUTH_TOKEN'))delete s.env[name];
    }
    if (!isOfficialAnthropic && prov.baseUrl) {
      // Claude Code appends /v1/messages to ANTHROPIC_BASE_URL
      const base = stripV1(prov.baseUrl);
      s.env = { ...(s.env || {}), ANTHROPIC_BASE_URL: base, ANTHROPIC_MODEL: model };
      if (prov.key) {
        s.env.ANTHROPIC_AUTH_TOKEN=prov.key;
        ownKey(pid,fp,['env','ANTHROPIC_AUTH_TOKEN'],prov.key);
      }

    } else if (s.env) {
      delete s.env.ANTHROPIC_BASE_URL;
      delete s.env.ANTHROPIC_MODEL;

      if (Object.keys(s.env).length === 0) delete s.env;
    }
    if(isOfficialAnthropic && prov.key) {
      s.env??={};s.env.ANTHROPIC_API_KEY=prov.key;
      ownKey(pid,fp,['env','ANTHROPIC_API_KEY'],prov.key);
    }
    writeJson(fp, s);
    return isOfficialAnthropic
      ? 'settings.json updated'
      : 'settings.json updated (ANTHROPIC_BASE_URL — endpoint must support Anthropic /v1/messages)';
  },
};
