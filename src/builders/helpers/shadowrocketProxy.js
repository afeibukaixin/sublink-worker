// Local Shadowrocket nodes use password for a VLESS/VMess UUID and peer for SNI.
export function formatShadowrocketProxy(proxy) {
    const { type, server, server_port: port, tls, transport } = proxy;
    if (!server || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    const params = [];
    const set = (key, value) => {
        if (value != null && value !== '') params.push(`${key}=${value}`);
    };

    switch (type) {
        case 'vless':
        case 'vmess':
            if (!proxy.uuid) return null;
            set('password', proxy.uuid);
            if (type === 'vmess') {
                set('alterId', proxy.alter_id ?? 0);
                set('method', proxy.security || 'auto');
            } else {
                set('flow', proxy.flow);
                if (proxy.flow === 'xtls-rprx-vision') set('xtls', 2);
                set('encryption', proxy.encryption);
            }
            break;
        case 'shadowsocks':
            if (!proxy.password || !proxy.method || proxy.plugin) return null;
            set('method', proxy.method);
            set('password', proxy.password);
            break;
        case 'trojan':
        case 'anytls':
            if (!proxy.password) return null;
            set('password', proxy.password);
            break;
        case 'hysteria2':
            if (!proxy.password && !proxy.auth) return null;
            set('auth', proxy.password || proxy.auth);
            set('obfs', proxy.obfs?.type);
            set('obfsParam', proxy.obfs?.password);
            set('udp', 1);
            break;
        case 'tuic':
            if (!proxy.uuid || !proxy.password) return null;
            set('user', proxy.uuid);
            set('password', proxy.password);
            set('udp', 1);
            break;
        default:
            return null;
    }
    if (tls?.enabled) {
        set('tls', 'true');
        set('peer', tls.server_name);
        if (tls.insecure) set('allowInsecure', 1);
        set('fp', tls.utls?.fingerprint);
        if (tls.reality?.enabled) {
            if (!tls.reality.public_key) return null;
            set('pbk', tls.reality.public_key);
            set('sid', tls.reality.short_id);
            set('support-x25519mlkem768', tls.reality.support_x25519mlkem768);
        }
        const alpn = tls.alpn || proxy.alpn;
        set('alpn', Array.isArray(alpn) ? alpn.join('|') : alpn);
    }
    if (transport?.type === 'ws') {
        set('obfs', 'websocket');
        set('obfsParam', transport.headers?.Host || transport.headers?.host);
        set('path', transport.path);
    } else if (transport?.type === 'grpc') {
        set('obfs', 'grpc');
        set('path', transport.service_name);
    } else if (transport?.type && transport.type !== 'tcp') {
        return null;
    }
    if (proxy.udp && type !== 'tuic' && type !== 'hysteria2') set('udp', 1);
    const fields = [type === 'shadowsocks' ? 'ss' : type, server, port, ...params];
    if (fields.some(field => /[\r\n,]/.test(field))) return null;
    return fields.join(',');
}
