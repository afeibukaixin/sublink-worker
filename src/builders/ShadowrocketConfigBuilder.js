import { BaseConfigBuilder } from './BaseConfigBuilder.js';
import { addProxyWithDedup } from './helpers/proxyHelpers.js';
import { buildNodeSelectMembers, buildSelectorMembers, uniqueNames } from './helpers/groupBuilder.js';
import { formatShadowrocketProxy } from './helpers/shadowrocketProxy.js';
import { DIRECT_DEFAULT_RULES, REJECT_ACTION_RULES } from '../config/rules.js';
import { shadowrocketRules } from '../config/shadowrocketRules.js';
import { groupProxiesByCountry } from '../utils.js';
import { InvalidPayloadError, ServiceError } from '../services/errors.js';

const notice = /剩余流量|流量剩余|距离下次重置|流量重置|套餐到期|到期时间|官网/;
const hk05 = /^(?:🇭🇰\s*)?(?:Hong Kong|香港|HK)\s*0?5$/i;
const speedTest = 'interval=300,url=https://www.gstatic.com/generate_204';

function validName(name) {
    return typeof name === 'string' && name.trim() && !/[\r\n,=]/.test(name)
        && !/^(?:[#;\[]|DIRECT$|PROXY$|REJECT$)/i.test(name.trim());
}

export class ShadowrocketConfigBuilder extends BaseConfigBuilder {
    constructor({ input, selectedRules, customRules, lang, userAgent, groupByCountry, includeAutoSelect, url }) {
        // Prefer the structured upstream format so Reality parameters survive conversion.
        super(input, { proxies: [] }, lang, userAgent || 'mihomo/1.19.35', groupByCountry, includeAutoSelect);
        this.selectedRules = selectedRules;
        this.customRules = customRules;
        this.url = new URL(url);
        this.groups = new Map();
        this.countryNames = [];
        this.label = key => this.t('outboundNames.' + key);
        this.reserved = new Set([...this.getOutboundsList(), 'Node Select', 'Auto Select',
            'Relay Select', 'Relay Auto', 'Manual Switch', 'Fall Back'].map(this.label));
        for (const rule of customRules) {
            if (!validName(rule?.name) || this.reserved.has(rule.name)) {
                throw new InvalidPayloadError('Invalid or duplicate policy name');
            }
            this.reserved.add(rule.name);
        }
    }

    // Only import server definitions. The remote provider must not replace the selected policy.
    applyConfigOverrides() {}

    getProxies() { return this.config.proxies; }
    getProxyName(proxy) { return proxy.name; }

    convertProxy(proxy) {
        const name = proxy.tag?.trim?.();
        if (!validName(name) || notice.test(name) || name.includes('自选前置')) return null;
        const value = formatShadowrocketProxy(proxy);
        if (!value) return null;
        return { name: this.reserved.has(name) ? name + ' (node)' : name, value };
    }

    addProxyToConfig(proxy) {
        addProxyWithDedup(this.config.proxies, proxy);
    }

    addGroup(name, names, preferred, options = '') {
        const members = uniqueNames([preferred, ...names]);
        if (members.length === 0 || members.includes(name)) {
            throw new InvalidPayloadError('Empty or recursive policy group');
        }
        const tail = options || `policy-select-name=${members[0]}`;
        this.groups.set(name, [options ? 'url-test' : 'select', ...members, tail].join(','));
    }

    addAutoSelectGroup(nodes) {
        if (!nodes.length) throw new ServiceError('No usable subscription nodes', 502);
        const relayAuto = this.label('Relay Auto');
        const candidates = [...nodes];
        if (this.includeAutoSelect) {
            this.addGroup(this.label('Auto Select'), nodes, null, speedTest);
            this.addGroup(relayAuto, nodes, null, speedTest + ',hidden=1');
            candidates.unshift(relayAuto);
        }
        // Never include a policy group that can route back to a local egress.
        this.addGroup(this.label('Relay Select'), candidates, nodes.find(n => hk05.test(n)));
    }

    selectorOptions(nodes) {
        return {
            proxyList: nodes, translator: this.t, includeAutoSelect: this.includeAutoSelect,
            groupByCountry: this.groupByCountry, countryGroupNames: this.countryNames,
            manualGroupName: this.label('Manual Switch')
        };
    }

    addNodeSelectGroup(nodes) {
        this.addGroup(this.label('Node Select'), buildNodeSelectMembers(this.selectorOptions(nodes)));
    }

    addCountryGroups() {
        const nodes = this.getProxyList();
        this.addGroup(this.label('Manual Switch'), nodes);
        for (const { emoji, name, proxies } of Object.values(groupProxiesByCountry(nodes))) {
            const group = `${emoji} ${name}`;
            if (this.reserved.has(group) || nodes.includes(group)) continue;
            this.countryNames.push(group);
            this.addGroup(group, proxies, null, this.includeAutoSelect ? speedTest : '');
        }
        this.addNodeSelectGroup(nodes);
    }

    addOutboundGroups(outbounds, nodes) {
        const members = buildSelectorMembers(this.selectorOptions(nodes));
        for (const key of outbounds) {
            let preferred = this.label('Node Select');
            if (DIRECT_DEFAULT_RULES.has(key) || key === 'Apple') preferred = 'DIRECT';
            if (REJECT_ACTION_RULES.has(key)) preferred = 'REJECT';
            this.addGroup(this.label(key), members, preferred);
        }
    }

    addCustomRuleGroups(nodes) {
        const members = buildSelectorMembers(this.selectorOptions(nodes));
        for (const rule of this.customRules) this.addGroup(rule.name, members);
    }

    addFallBackGroup(nodes) {
        this.addGroup(this.label('Fall Back'), buildSelectorMembers(this.selectorOptions(nodes)));
    }

    formatConfig() {
        const policyName = key => this.groups.has(key) ? key : this.label(key);
        return [
            '[General]',
            'update-url = ' + this.url.href,
            'close-if-proxy-chain-missing = true',
            '',
            '[Proxy]',
            ...this.config.proxies.map(({ name, value }) => `${name} = ${value}`),
            '',
            '[Proxy Group]',
            ...Array.from(this.groups, ([name, value]) => `${name} = ${value}`),
            '',
            '[Rule]',
            ...shadowrocketRules(this.generateRules(), this.url.origin, policyName),
            ''
        ].join('\n');
    }
}
