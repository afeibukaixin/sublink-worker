import { CLASH_SITE_RULE_SET_BASE_URL, CLASH_IP_RULE_SET_BASE_URL } from './ruleUrls.js';
import { InvalidPayloadError, ServiceError } from '../services/errors.js';

const sources = new Map([
    ['geosite', CLASH_SITE_RULE_SET_BASE_URL],
    ['geoip', CLASH_IP_RULE_SET_BASE_URL]
]);

// MetaCubeX publishes plain .list files alongside the binary .mrs files used by Clash.
export async function shadowrocketRuleSet(kind, name) {
    const base = sources.get(kind);
    if (!base || !/^[a-z0-9_!@-]+(?:\.[a-z0-9_!@-]+)*$/i.test(name)) {
        throw new InvalidPayloadError('Invalid rule set');
    }
    // A CDN edge can fail for individual lists even when the source branch is healthy.
    let response = await fetch(base + name + '.list').catch(() => null);
    if (!response?.ok) {
        const source = `https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/${kind}/${name}.list`;
        response = await fetch(source);
        if (!response.ok) {
            throw new ServiceError('Rule set unavailable', response.status === 404 ? 404 : 502);
        }
    }
    const lines = (await response.text()).trim().split('\n');
    const result = [];
    for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        if (kind === 'geoip') {
            // Shadowrocket uses IP-CIDR for both address families.
            if (!/^[\da-f.:]+\/\d+$/i.test(line)) throw new ServiceError('Invalid IP list', 502);
            result.push('IP-CIDR,' + line);
        } else {
            const suffix = line.startsWith('+.');
            const domain = suffix ? line.slice(2) : line;
            if (!/^[\w.-]+$/.test(domain)) throw new ServiceError('Invalid domain list', 502);
            result.push((suffix ? 'DOMAIN-SUFFIX,' : 'DOMAIN,') + domain);
        }
    }
    if (!result.length) throw new ServiceError('Empty rule set', 502);
    return result.join('\n') + '\n';
}

// Keep rule sets independent of the subscription URL, which can contain credentials.
export function shadowrocketRules(rules, origin, translate) {
    const domains = [];
    const addresses = [];
    const sourceIps = [];
    for (const rule of rules) {
        const policy = translate(rule.outbound);
        for (const cidr of rule.src_ip_cidr || []) sourceIps.push(`SRC-IP-CIDR,${cidr},${policy}`);
        for (const suffix of rule.domain_suffix || []) domains.push(`DOMAIN-SUFFIX,${suffix},${policy}`);
        for (const word of rule.domain_keyword || []) domains.push(`DOMAIN-KEYWORD,${word},${policy}`);
        for (const name of rule.site_rules || []) {
            domains.push(`RULE-SET,${origin}/shadowrocket/rules/geosite/${name},${policy}`);
        }
        for (const name of rule.ip_rules || []) {
            addresses.push(`RULE-SET,${origin}/shadowrocket/rules/geoip/${name},${policy},no-resolve`);
        }
        for (const cidr of rule.ip_cidr || []) addresses.push(`IP-CIDR,${cidr},${policy},no-resolve`);
    }
    const lines = [...sourceIps, ...domains, ...addresses, `FINAL,${translate('Fall Back')}`];
    if (lines.some(line => /[\r\n]/.test(line))) throw new InvalidPayloadError('Invalid rule');
    return lines;
}
