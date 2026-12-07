/* ============================================================
   NETWORK TOOLS — all client-side
   ============================================================ */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const esc = s => (window.Utils && Utils.esc) ? Utils.esc(String(s)) : String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ── Shared helpers ──────────────────────────────────────
    function setMsg(el, text, type) {
        if (!el) return;
        el.textContent = text || '';
        el.className = 'tool-msg' + (type ? ' ' + type : '');
    }

    function busy(btn, isBusy, busyHtml) {
        if (!btn) return;
        if (isBusy) {
            btn.dataset.html = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Working…';
            if (busyHtml) btn.innerHTML = busyHtml;
        } else {
            btn.disabled = false;
            if (btn.dataset.html) { btn.innerHTML = btn.dataset.html; delete btn.dataset.html; }
        }
    }

    function kv(el, rows) {
        if (!el) return;
        el.innerHTML = rows
            .filter(r => r && r[1] !== undefined && r[1] !== null && r[1] !== '')
            .map(r => `<div class="kv-item${r[2] ? ' wide' : ''}"><dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd></div>`)
            .join('');
    }

    function copyText(text, label) {
        if (!text) return;
        if (window.Utils && Utils.copyToClipboard) return Utils.copyToClipboard(text);
        navigator.clipboard.writeText(text).catch(() => {});
    }

    function httpError(res) {
        return new Error('HTTP ' + res.status);
    }

    async function fetchWithTimeout(url, opts, ms) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ms || 12000);
        try {
            return await fetch(url, Object.assign({ cache: 'no-store' }, opts, { signal: ctrl.signal }));
        } finally {
            clearTimeout(timer);
        }
    }

    async function fetchJSON(url, ms) {
        const res = await fetchWithTimeout(url, { headers: { 'Accept': 'application/json' } }, ms);
        if (!res.ok) throw httpError(res);
        return res.json();
    }

    function hostOnly(raw) {
        let v = String(raw || '').trim();
        if (!v) return '';
        v = v.replace(/^[a-z]+:\/\//i, '').split('/')[0].split('?')[0].split('#')[0];
        try { v = new URL('https://' + v).hostname; } catch (e) { /* keep */ }
        return v.replace(/^\[|\]$/g, '');
    }

    function fmt(n, d) {
        return Number(n).toFixed(d === undefined ? 1 : d);
    }

    // ── Sidebar router ──────────────────────────────────────
    (function initRouter() {
        const links = Array.from(document.querySelectorAll('.tools-nav-link'));
        const views = Array.from(document.querySelectorAll('.tool-view'));
        if (!links.length || !views.length) return;

        const hashId = () => location.hash.replace(/^#\/?/, '');

        function show(id) {
            const target = views.some(v => v.id === id) ? id : views[0].id;
            views.forEach(v => v.classList.toggle('active', v.id === target));
            links.forEach(l => l.classList.toggle('active', l.dataset.tool === target));
            // "#/tool" never matches an element id, so the browser won't jump to it
            if (location.hash !== '#/' + target) history.replaceState(null, '', '#/' + target);
            const activeLink = links.find(l => l.dataset.tool === target);
            const navScroller = activeLink && activeLink.closest('.tools-nav');
            if (navScroller) {
                const left = activeLink.offsetLeft - navScroller.clientWidth / 2 + activeLink.clientWidth / 2;
                navScroller.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
            }
            window.scrollTo({ top: 0, behavior: 'auto' });
        }

        links.forEach(l => l.addEventListener('click', e => {
            e.preventDefault();
            show(l.dataset.tool);
        }));
        window.addEventListener('hashchange', () => show(hashId()));
        show(hashId() || 'speed');
    })();

    // ── Speed test ──────────────────────────────────────────
    (function initSpeed() {
        const start = $('speedStart'), stop = $('speedStop'), copy = $('speedCopy');
        if (!start) return;

        const valEl = $('speedValue'), phaseEl = $('speedPhase'), barEl = $('speedBar');
        const statEls = { ping: $('statPing'), jitter: $('statJitter'), down: $('statDown'), up: $('statUp') };
        const msgEl = $('speedMsg');
        const DOWN_URL = 'https://speed.cloudflare.com/__down?bytes=';
        const UP_URL = 'https://speed.cloudflare.com/__up';
        let running = false;
        let ctrl = null;
        let lastResult = '';

        function stat(name, text, cls) {
            const el = statEls[name];
            if (!el) return;
            el.textContent = text;
            const box = el.closest('.speed-stat');
            if (!box) return;
            box.classList.remove('active', 'done');
            if (cls) box.classList.add(cls);
        }

        function resetStats() {
            ['ping', 'jitter', 'down', 'up'].forEach(n => stat(n, '–'));
        }

        function setPhase(text) { if (phaseEl) phaseEl.textContent = text; }
        function setBar(pct) { if (barEl) barEl.style.width = Math.max(0, Math.min(100, pct)) + '%'; }
        function setValue(mbps) { if (valEl) valEl.textContent = mbps >= 100 ? Math.round(mbps) : fmt(mbps); }

        async function measureLatency() {
            setPhase('Latency');
            stat('ping', '…', 'active');
            const samples = [];
            for (let i = 0; i < 5; i++) {
                const t0 = performance.now();
                const res = await fetch(DOWN_URL + '0&t=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
                await res.arrayBuffer();
                samples.push(performance.now() - t0);
                setBar(2 + (i + 1) * 1.6);
            }
            const ping = samples.reduce((a, b) => a + b, 0) / samples.length;
            let jitter = 0;
            for (let i = 1; i < samples.length; i++) jitter += Math.abs(samples[i] - samples[i - 1]);
            jitter = jitter / (samples.length - 1);
            stat('ping', fmt(ping) + ' ms', 'done');
            stat('jitter', fmt(jitter) + ' ms', 'done');
            return { ping, jitter };
        }

        async function measureDownload() {
            setPhase('Download');
            stat('down', '…', 'active');
            const t0 = performance.now();
            const res = await fetch(DOWN_URL + '25000000&t=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
            if (!res.ok) throw httpError(res);

            let received = 0;
            if (res.body && res.body.getReader) {
                const reader = res.body.getReader();
                for (;;) {
                    const chunk = await reader.read();
                    if (chunk.done) break;
                    received += chunk.value ? chunk.value.length : 0;
                    const secs = (performance.now() - t0) / 1000;
                    if (secs > 0.15) {
                        const mbps = (received * 8) / secs / 1e6;
                        setValue(mbps);
                        setBar(10 + Math.min(55, (received / 25000000) * 55));
                    }
                }
            } else {
                const buf = await res.arrayBuffer();
                received = buf.byteLength;
            }
            const secs = Math.max((performance.now() - t0) / 1000, 0.001);
            const mbps = (received * 8) / secs / 1e6;
            setValue(mbps);
            setBar(65);
            stat('down', fmt(mbps, mbps >= 100 ? 0 : 1) + ' Mbps', 'done');
            return mbps;
        }

        async function measureUpload() {
            setPhase('Upload');
            stat('up', '…', 'active');
            const bytes = 10 * 1024 * 1024;
            const payload = new Uint8Array(bytes);
            crypto.getRandomValues(payload.subarray(0, 65536));
            const t0 = performance.now();
            const res = await fetch(UP_URL + '?t=' + Date.now(), {
                method: 'POST',
                body: payload,
                cache: 'no-store',
                signal: ctrl.signal
            });
            await res.arrayBuffer().catch(() => {});
            const secs = Math.max((performance.now() - t0) / 1000, 0.001);
            const mbps = (bytes * 8) / secs / 1e6;
            setValue(mbps);
            setBar(100);
            stat('up', fmt(mbps) + ' Mbps', 'done');
            return mbps;
        }

        async function run() {
            if (running) return;
            running = true;
            ctrl = new AbortController();
            lastResult = '';
            resetStats();
            setValue(0);
            setBar(0);
            start.disabled = true;
            stop.disabled = false;
            setMsg(msgEl, 'Testing against Cloudflare edge…');
            const t0 = performance.now();

            try {
                const { ping, jitter } = await measureLatency();
                const down = await measureDownload();
                const up = await measureUpload();
                const secs = ((performance.now() - t0) / 1000).toFixed(1);
                setPhase('Done');
                setMsg(msgEl, `Complete in ${secs}s · ${fmt(ping)} ms ping · ${fmt(down)} ↓ · ${fmt(up)} ↑ Mbps`, 'ok');
                lastResult = [
                    'Shadat Hossain — Network Tools speed test',
                    `Ping: ${fmt(ping)} ms`,
                    `Jitter: ${fmt(jitter)} ms`,
                    `Download: ${fmt(down)} Mbps`,
                    `Upload: ${fmt(up)} Mbps`,
                    `Tested: ${new Date().toISOString()}`
                ].join('\n');
            } catch (err) {
                if (err && err.name === 'AbortError') {
                    setPhase('Stopped');
                    setMsg(msgEl, 'Test stopped.', '');
                } else {
                    console.error(err);
                    setPhase('Error');
                    setMsg(msgEl, 'Speed test failed: ' + (err.message || err), 'err');
                }
            } finally {
                running = false;
                start.disabled = false;
                stop.disabled = true;
                if (barEl && !lastResult) setBar(0);
            }
        }

        start.addEventListener('click', run);
        stop.addEventListener('click', () => { if (ctrl) ctrl.abort(); });
        copy.addEventListener('click', () => {
            if (!lastResult) return setMsg(msgEl, 'Run a test first.', 'err');
            copyText(lastResult);
        });
    })();

    // ── Public IP ───────────────────────────────────────────
    (function initPublicIp() {
        const valEl = $('ipValue'), details = $('ipDetails');
        if (!valEl) return;
        const refresh = $('ipRefresh'), copyBtn = $('ipCopy'), msg = $('ipMsg');
        let current = '';

        async function load() {
            busy(refresh, true);
            valEl.textContent = '…';
            details.innerHTML = '';
            setMsg(msg, '');
            try {
                const d = await fetchJSON('https://ipwho.is/', 12000);
                if (!d || d.success === false) throw new Error(d && d.message ? d.message : 'Lookup failed');
                current = d.ip || '';
                valEl.textContent = current || 'Unknown';
                const tz = d.timezone || {};
                kv(details, [
                    ['Type', d.type || ''],
                    ['ISP', d.connection && d.connection.isp],
                    ['Organization', d.connection && d.connection.org],
                    ['ASN', d.connection && d.connection.asn],
                    ['City', d.city],
                    ['Region', d.region],
                    ['Country', d.country],
                    ['Timezone', tz.id ? tz.id + (tz.utc ? ' (' + tz.utc + ')' : '') : ''],
                    ['Coordinates', (d.latitude != null && d.longitude != null) ? d.latitude + ', ' + d.longitude : '']
                ]);
            } catch (err) {
                try {
                    const d = await fetchJSON('https://api.ipify.org?format=json', 10000);
                    current = d.ip || '';
                    valEl.textContent = current || 'Unknown';
                    setMsg(msg, 'Provider details unavailable — showing IP only.', 'err');
                } catch (e2) {
                    valEl.textContent = '—';
                    setMsg(msg, 'Could not detect your IP: ' + (err.message || err), 'err');
                }
            } finally {
                busy(refresh, false);
            }
        }

        if (refresh) refresh.addEventListener('click', load);
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(current));
        load();
    })();

    // ── Subnet calculator ───────────────────────────────────
    (function initSubnet() {
        const input = $('subnetInput'), btn = $('subnetBtn'), out = $('subnetOut'), msg = $('subnetMsg');
        if (!input) return;

        const ipToLong = ip => {
            const p = ip.split('.');
            if (p.length !== 4) return null;
            let n = 0;
            for (const part of p) {
                if (!/^\d{1,3}$/.test(part)) return null;
                const v = Number(part);
                if (v > 255) return null;
                n = n * 256 + v;
            }
            return n;
        };
        const longToIp = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
        const maskFromPrefix = p => (p === 0 ? 0 : (0xFFFFFFFF << (32 - p)) >>> 0);
        const prefixFromMask = m => {
            let p = 0;
            for (let i = 31; i >= 0; i--) {
                if ((m >>> i) & 1) p++;
                else break;
            }
            return p;
        };

        function calc() {
            const raw = input.value.trim();
            if (!raw) return setMsg(msg, 'Enter an IPv4 address with a prefix or mask.', 'err');

            let ipPart, maskPart;
            const slash = raw.match(/^([\d.]+)\/(\d{1,2})$/);
            if (slash) {
                ipPart = slash[1];
                maskPart = slash[2];
            } else {
                const two = raw.split(/\s+/);
                if (two.length === 2) { ipPart = two[0]; maskPart = two[1]; }
                else return setMsg(msg, 'Use 192.168.1.10/24 or 192.168.1.10 255.255.255.0', 'err');
            }

            const ipInt = ipToLong(ipPart);
            if (ipInt === null) return setMsg(msg, 'That is not a valid IPv4 address.', 'err');

            let prefix;
            if (/^\d{1,2}$/.test(maskPart)) {
                prefix = Number(maskPart);
                if (prefix > 32) return setMsg(msg, 'Prefix must be 0–32.', 'err');
            } else {
                const m = ipToLong(maskPart);
                if (m === null) return setMsg(msg, 'That is not a valid subnet mask.', 'err');
                prefix = prefixFromMask(m);
                if (maskFromPrefix(prefix) !== m) return setMsg(msg, 'Subnet mask is not contiguous.', 'err');
            }

            const mask = maskFromPrefix(prefix);
            const wildcard = (~mask) >>> 0;
            const network = (ipInt & mask) >>> 0;
            const broadcast = (network | wildcard) >>> 0;
            const total = Math.pow(2, 32 - prefix);
            const usable = prefix >= 31 ? total : total - 2;
            const first = prefix >= 31 ? network : network + 1;
            const last = prefix >= 31 ? broadcast : broadcast - 1;

            let cls;
            const firstOctet = (ipInt >>> 24) & 255;
            if (firstOctet < 128) cls = firstOctet === 127 ? 'A (loopback range)' : 'A';
            else if (firstOctet < 192) cls = 'B';
            else if (firstOctet < 224) cls = 'C';
            else if (firstOctet < 240) cls = 'D (multicast)';
            else cls = 'E (reserved)';

            const isIn = (net, bits) => ((ipInt & maskFromPrefix(bits)) >>> 0) === ipToLong(net);
            let scope = 'Public';
            if (isIn('10.0.0.0', 8) || isIn('172.16.0.0', 12) || isIn('192.168.0.0', 16)) scope = 'Private (RFC 1918)';
            else if (isIn('127.0.0.0', 8)) scope = 'Loopback';
            else if (isIn('169.254.0.0', 16)) scope = 'Link-local (APIPA)';
            else if (isIn('100.64.0.0', 10)) scope = 'CGNAT (RFC 6598)';
            else if (firstOctet >= 224) scope = 'Multicast / Reserved';
            else if (isIn('0.0.0.0', 8)) scope = 'This network';

            kv(out, [
                ['Address', ipPart],
                ['CIDR', longToIp(ipInt) + '/' + prefix],
                ['Network', longToIp(network) + '/' + prefix],
                ['Broadcast', prefix >= 31 ? '—' : longToIp(broadcast)],
                ['First host', longToIp(first)],
                ['Last host', longToIp(last)],
                ['Usable hosts', usable.toLocaleString()],
                ['Subnet mask', longToIp(mask)],
                ['Wildcard mask', longToIp(wildcard)],
                ['Prefix', '/' + prefix],
                ['Class', cls],
                ['Scope', scope]
            ]);
            setMsg(msg, 'Calculated.', 'ok');
        }

        btn.addEventListener('click', calc);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') calc(); });
    })();

    // ── DNS lookup ──────────────────────────────────────────
    (function initDns() {
        const input = $('dnsInput'), type = $('dnsType'), btn = $('dnsBtn'), out = $('dnsOut'), msg = $('dnsMsg');
        if (!input) return;
        const TYPE_NAMES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 257: 'CAA' };

        async function lookup() {
            let name = input.value.trim();
            if (!name) return setMsg(msg, 'Enter a domain or IP.', 'err');
            const qtype = type.value;
            if (qtype === 'PTR' && /^\d{1,3}(\.\d{1,3}){3}$/.test(name)) {
                name = name.split('.').reverse().join('.') + '.in-addr.arpa';
            }

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Querying Google DNS over HTTPS…');
            try {
                const url = `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${qtype}`;
                const d = await fetchJSON(url, 12000);
                const answers = Array.isArray(d.Answer) ? d.Answer : [];
                if (!answers.length) {
                    const codes = { 0: 'No records of this type', 3: 'NXDOMAIN — domain does not exist', 2: 'Server failure' };
                    setMsg(msg, codes[d.Status] || ('No answer (status ' + d.Status + ')'), 'err');
                    return;
                }
                out.innerHTML = '<table class="dns-table"><thead><tr><th>Name</th><th>TTL</th><th>Type</th><th>Data</th></tr></thead><tbody>' +
                    answers.map(a => `<tr><td>${esc(a.name || '')}</td><td>${esc(a.TTL || '')}</td><td class="type">${esc(TYPE_NAMES[a.type] || a.type)}</td><td>${esc(a.data || '')}</td></tr>`).join('') +
                    '</tbody></table>';
                setMsg(msg, answers.length + ' record' + (answers.length === 1 ? '' : 's') + ' found.', 'ok');
            } catch (err) {
                setMsg(msg, 'Lookup failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', lookup);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') lookup(); });
    })();

    // ── WHOIS / RDAP ────────────────────────────────────────
    (function initWhois() {
        const input = $('whoisInput'), btn = $('whoisBtn'), out = $('whoisOut'), msg = $('whoisMsg');
        if (!input) return;
        const isIp = s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || s.includes(':');

        function vcardName(entity) {
            const v = entity && entity.vcardArray && entity.vcardArray[1];
            if (!Array.isArray(v)) return '';
            const fn = v.find(x => x[0] === 'fn');
            return fn ? String(fn[3]).replace(/\\,/g, ',') : '';
        }
        function eventMap(events) {
            const map = {};
            (events || []).forEach(e => {
                const a = (e.eventAction || '').toLowerCase();
                if (a === 'registration') map.registered = e.eventDate;
                else if (a === 'expiration') map.expires = e.eventDate;
                else if (a === 'last changed' || a === 'last update of rdap database') map.updated = e.eventDate;
            });
            return map;
        }
        const date = d => { try { return new Date(d).toISOString().slice(0, 10); } catch (e) { return d || ''; } };

        async function go() {
            let q = input.value.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
            if (!q) return setMsg(msg, 'Enter a domain or IP address.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Querying RDAP…');
            try {
                const res = await fetchWithTimeout(`https://rdap.org/${isIp(q) ? 'ip' : 'domain'}/${encodeURIComponent(q)}`, { headers: { Accept: 'application/rdap+json' } }, 15000);
                if (res.status === 404) {
                    setMsg(msg, 'No RDAP record found — the domain may be available.', '');
                    return;
                }
                if (!res.ok) throw httpError(res);
                const d = await res.json();

                if (isIp(q)) {
                    const org = (d.entities || []).map(vcardName).filter(Boolean)[0] || '';
                    kv(out, [
                        ['Handle', d.handle],
                        ['Name', d.name],
                        ['Range', d.startAddress && d.endAddress ? d.startAddress + ' – ' + d.endAddress : ''],
                        ['Type', d.type],
                        ['Country', d.country],
                        ['Organization', org],
                        ['Status', (d.status || []).join(', ')],
                        ['Last changed', date(d.events && d.events[0] && d.events[0].eventDate)]
                    ]);
                } else {
                    const registrar = (d.entities || []).find(e => (e.roles || []).includes('registrar')) || (d.entities || [])[0];
                    const ev = eventMap(d.events);
                    kv(out, [
                        ['Domain', d.unicodeName || d.ldhName || q],
                        ['Registrar', vcardName(registrar)],
                        ['Registered', date(ev.registered)],
                        ['Expires', date(ev.expires)],
                        ['Updated', date(ev.updated)],
                        ['Status', (d.status || []).join(', ')],
                        ['Name servers', (d.nameservers || []).map(n => n.ldhName).filter(Boolean).slice(0, 6).join(', '), true],
                        ['DNSSEC', d.secureDNS && d.secureDNS.delegationSigned ? 'Signed' : 'Unsigned']
                    ]);
                }
                setMsg(msg, 'RDAP record loaded.', 'ok');
            } catch (err) {
                console.error(err);
                setMsg(msg, 'RDAP lookup failed (CORS, rate-limit or unknown host). ' + (err.message || ''), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── Domain to IP ────────────────────────────────────────
    (function initDomainIp() {
        const input = $('domainIpInput'), btn = $('domainIpBtn'), out = $('domainIpOut'), msg = $('domainIpMsg');
        if (!input) return;

        async function resolve() {
            const host = hostOnly(input.value);
            if (!host) return setMsg(msg, 'Enter a domain name.', 'err');
            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Resolving via Google DoH…');
            try {
                const q = t => fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${t}`, 12000);
                const [a, aaaa] = await Promise.all([q('A'), q('AAAA')]);
                const v4 = (a.Answer || []).filter(r => r.type === 1).map(r => r.data);
                const v6 = (aaaa.Answer || []).filter(r => r.type === 28).map(r => r.data);
                if (!v4.length && !v6.length) {
                    setMsg(msg, 'No A or AAAA records found for ' + host + '.', 'err');
                    return;
                }
                kv(out, [
                    ['Hostname', host],
                    ['IPv4', v4.join(', ') || 'None', !v6.length],
                    ['IPv6', v6.join(', ') || 'None', !v4.length]
                ]);
                setMsg(msg, (v4.length + v6.length) + ' address(es) found.', 'ok');
            } catch (err) {
                setMsg(msg, 'Resolution failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', resolve);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') resolve(); });
    })();

    // ── Domain availability ─────────────────────────────────
    (function initAvailability() {
        const input = $('availInput'), btn = $('availBtn'), out = $('availOut'), msg = $('availMsg');
        if (!input) return;
        const EXTS = ['com', 'net', 'org', 'io', 'co', 'dev', 'app', 'info'];
        let running = false;

        function chip(domain, state) {
            const label = { free: 'Free', taken: 'Taken', unknown: 'Unknown' }[state];
            const el = document.createElement('span');
            el.className = 'avail-chip ' + state;
            el.textContent = domain + ' — ' + label;
            out.appendChild(el);
        }

        async function check(domain) {
            try {
                const res = await fetchWithTimeout('https://rdap.org/domain/' + encodeURIComponent(domain), { method: 'GET' }, 10000);
                if (res.status === 404) return 'free';
                if (res.ok) return 'taken';
                return 'unknown';
            } catch (e) {
                return 'unknown';
            }
        }

        async function go() {
            if (running) return;
            let raw = input.value.trim().toLowerCase().replace(/^[a-z]+:\/\//i, '').replace(/^(www\.)/, '').replace(/\/.*$/, '');
            if (!raw) return setMsg(msg, 'Enter a name or domain.', 'err');

            const domains = raw.includes('.')
                ? [raw]
                : EXTS.map(ext => raw.replace(/[^a-z0-9-]/g, '') + '.' + ext);

            if (!domains[0] || domains[0].startsWith('.')) return setMsg(msg, 'Invalid domain name.', 'err');

            running = true;
            out.innerHTML = '';
            busy(btn, true);
            setMsg(msg, 'Checking ' + domains.length + ' domain(s) via RDAP…');
            let free = 0, taken = 0;

            try {
                for (const domain of domains) {
                    const state = await check(domain);
                    if (state === 'free') free++;
                    if (state === 'taken') taken++;
                    chip(domain, state);
                    setMsg(msg, 'Checked ' + (free + taken) + ' of ' + domains.length + '…');
                    await new Promise(r => setTimeout(r, 120));
                }
                setMsg(msg, `${free} available · ${taken} taken · ${domains.length - free - taken} unknown. RDAP is indicative, not a purchase guarantee.`, 'ok');
            } finally {
                running = false;
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── HTTPS ping ──────────────────────────────────────────
    (function initPing() {
        const input = $('pingInput'), countSel = $('pingCount'), btn = $('pingBtn'), stats = $('pingStats'), log = $('pingLog'), msg = $('pingMsg');
        if (!input) return;
        let running = false;

        function baseUrl(raw) {
            let v = raw.trim();
            if (!v) return null;
            if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
            try {
                const u = new URL(v);
                if (!u.hostname) return null;
                return u;
            } catch (e) { return null; }
        }

        async function onePing(base) {
            const u = new URL(base.toString());
            u.searchParams.set('sh_ping', Date.now() + '-' + Math.random().toString(36).slice(2, 7));
            u.hash = '';
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 5000);
            const t0 = performance.now();
            try {
                await fetch(u.toString(), { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal, redirect: 'follow' });
                return performance.now() - t0;
            } finally {
                clearTimeout(timer);
            }
        }

        async function go() {
            if (running) return;
            const base = baseUrl(input.value);
            if (!base) return setMsg(msg, 'Enter a host like dns.google or https://example.com', 'err');
            const count = Number(countSel.value) || 10;

            running = true;
            busy(btn, true);
            stats.innerHTML = '';
            log.hidden = false;
            log.textContent = 'PING ' + base.hostname + ' (HTTPS, ' + count + ' requests)\n';
            setMsg(msg, 'Running…');

            const rtts = [];
            let lost = 0;
            for (let i = 1; i <= count; i++) {
                try {
                    const ms = await onePing(base);
                    rtts.push(ms);
                    log.innerHTML += `<span class="ok">seq ${i}: ${fmt(ms)} ms</span>\n`;
                } catch (err) {
                    lost++;
                    log.innerHTML += `<span class="bad">seq ${i}: timeout / unreachable</span>\n`;
                }
                log.scrollTop = log.scrollHeight;
                await new Promise(r => setTimeout(r, 150));
            }

            const ok = rtts.length;
            if (ok) {
                const min = Math.min(...rtts), max = Math.max(...rtts);
                const avg = rtts.reduce((a, b) => a + b, 0) / ok;
                let jitter = 0;
                for (let i = 1; i < rtts.length; i++) jitter += Math.abs(rtts[i] - rtts[i - 1]);
                jitter = rtts.length > 1 ? jitter / (rtts.length - 1) : 0;
                const stat = (label, value) => `<div class="speed-stat"><b>${esc(value)}</b><small>${esc(label)}</small></div>`;
                stats.innerHTML =
                    stat('Sent', String(count)) + stat('Received', String(ok)) +
                    stat('Loss', Math.round((lost / count) * 100) + '%') +
                    stat('Min / Avg / Max', fmt(min) + ' / ' + fmt(avg) + ' / ' + fmt(max)) +
                    stat('Jitter', fmt(jitter) + ' ms');
                log.innerHTML += `\n--- ${base.hostname} stats ---\n` +
                    `${count} sent, ${ok} received, ${Math.round((lost / count) * 100)}% loss\n` +
                    `rtt min/avg/max = ${fmt(min)}/${fmt(avg)}/${fmt(max)} ms, jitter ${fmt(jitter)} ms\n`;
                setMsg(msg, 'Done. Requests are HTTPS (no-cors), so timing includes TLS and HTTP, not ICMP.', 'ok');
            } else {
                stats.innerHTML = `<div class="speed-stat"><b>${lost}</b><small>Lost</small></div>`;
                setMsg(msg, 'No replies. The host may block requests, offer no HTTPS, or CORS/network policy blocked it.', 'err');
            }

            running = false;
            busy(btn, false);
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── Password generator ──────────────────────────────────
    (function initPassword() {
        const out = $('pwValue'), copyBtn = $('pwCopy'), meter = $('pwMeter'), strength = $('pwStrength');
        if (!out) return;
        const generate = $('pwGenerate'), lenInput = $('pwLength'), lenVal = $('pwLenVal');
        const sets = {
            upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
            lower: 'abcdefghijklmnopqrstuvwxyz',
            digits: '0123456789',
            symbols: '!@#$%^&*()-_=+[]{};:,.?/'
        };
        const AMBIGUOUS = /[O0Il1o|`]/g;
        const boxes = {
            upper: $('pwUpper'), lower: $('pwLower'), digits: $('pwDigits'),
            symbols: $('pwSymbols'), noAmbiguous: $('pwNoAmbiguous')
        };

        function randInt(max) {
            const buf = new Uint32Array(1);
            const limit = Math.floor(4294967296 / max) * max;
            let v;
            do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
            return v % max;
        }

        function make() {
            const length = Math.max(8, Math.min(64, Number(lenInput.value) || 20));
            const noAmbiguous = boxes.noAmbiguous.checked;
            const pools = [];
            const names = ['upper', 'lower', 'digits', 'symbols'];
            names.forEach(name => {
                if (!boxes[name].checked) return;
                let pool = sets[name];
                if (noAmbiguous) pool = pool.replace(AMBIGUOUS, '');
                if (pool) pools.push(pool);
            });

            if (!pools.length) {
                out.value = '';
                meter.style.width = '0%';
                strength.textContent = 'Select at least one character set.';
                return;
            }

            const all = pools.join('');
            const chars = [];
            pools.forEach(pool => { if (chars.length < length) chars.push(pool[randInt(pool.length)]); });
            while (chars.length < length) chars.push(all[randInt(all.length)]);
            for (let i = chars.length - 1; i > 0; i--) {
                const j = randInt(i + 1);
                [chars[i], chars[j]] = [chars[j], chars[i]];
            }

            out.value = chars.join('');
            const entropy = length * Math.log2(all.length);
            let label, color, pct;
            if (entropy < 36) { label = 'Weak'; color = 'var(--accent-danger)'; }
            else if (entropy < 60) { label = 'Fair'; color = 'var(--accent-warning)'; }
            else if (entropy < 80) { label = 'Good'; color = 'var(--accent-primary)'; }
            else if (entropy < 110) { label = 'Strong'; color = 'var(--accent-success)'; }
            else { label = 'Very strong'; color = 'var(--accent-success)'; }
            pct = Math.max(6, Math.min(100, (entropy / 128) * 100));
            meter.style.width = pct + '%';
            meter.style.background = color;
            strength.textContent = label + ' · ~' + Math.round(entropy) + ' bits';
        }

        lenInput.addEventListener('input', () => { lenVal.textContent = lenInput.value; make(); });
        Object.keys(boxes).forEach(k => { if (boxes[k]) boxes[k].addEventListener('change', make); });
        generate.addEventListener('click', make);
        copyBtn.addEventListener('click', () => copyText(out.value));

        make();
    })();

    // ── Hash generator ──────────────────────────────────────
    (function initHash() {
        const text = $('hashInput'), file = $('hashFile'), algo = $('hashAlgo'), btn = $('hashBtn'), out = $('hashOut'), msg = $('hashMsg');
        if (!text) return;

        function toHex(buf) {
            return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        async function go() {
            const hasFile = file.files && file.files[0];
            const source = hasFile ? file.files[0] : text.value;
            if (!hasFile && !String(source).length) return setMsg(msg, 'Enter text or choose a file.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, hasFile ? 'Hashing file…' : 'Hashing text…');
            try {
                const data = hasFile ? await file.files[0].arrayBuffer() : new TextEncoder().encode(source);
                const digest = await crypto.subtle.digest(algo.value, data);
                const hex = toHex(digest);
                out.innerHTML = `<div class="hash-line"><span class="hash-label">${esc(algo.value)}</span><code>${esc(hex)}</code>
                    <button class="btn btn-outline btn-sm" data-hash-copy="${esc(hex)}" title="Copy"><i class="fas fa-copy"></i></button></div>`;
                setMsg(msg, hasFile ? `Hashed ${file.files[0].name} (${(data.byteLength / 1024).toFixed(1)} KB).` : 'Hash computed.', 'ok');
                const copyBtn = out.querySelector('[data-hash-copy]');
                if (copyBtn) copyBtn.addEventListener('click', () => copyText(copyBtn.dataset.hashCopy));
            } catch (err) {
                setMsg(msg, 'Hashing failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
    })();

    // ── Encoders & decoders ─────────────────────────────────
    (function initCodec() {
        const input = $('codecInput'), out = $('codecOut'), msg = $('codecMsg'), copyBtn = $('codecCopy');
        const mode = $('codecMode'), shift = $('codecShift');
        const encBtn = $('codecEncode'), decBtn = $('codecDecode');
        if (!input || !mode) return;

        const toBytes = s => new TextEncoder().encode(s);
        const fromBytes = b => new TextDecoder().decode(b);
        const bytesToHex = b => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
        const bytesToBin = b => Array.from(b).map(x => x.toString(2).padStart(8, '0')).join(' ');
        const b64encode = s => {
            let bin = '';
            for (const b of toBytes(s)) bin += String.fromCharCode(b);
            return btoa(bin);
        };
        const b64decode = s => fromBytes(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

        function hexDecode(s) {
            const clean = s.replace(/\s/g, '');
            if (!/^[0-9a-f]*$/i.test(clean) || clean.length % 2) throw new Error('Invalid hex');
            const bytes = new Uint8Array(clean.length / 2);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
            return fromBytes(bytes);
        }
        function binDecode(s) {
            const clean = s.replace(/[^01]/g, '');
            if (!clean.length || clean.length % 8) throw new Error('Invalid binary');
            const bytes = new Uint8Array(clean.length / 8);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 8, 8), 2);
            return fromBytes(bytes);
        }
        const htmlEncode = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const htmlDecode = s => {
            const t = document.createElement('textarea');
            t.innerHTML = s;
            return t.value;
        };
        const rot13 = s => s.replace(/[a-z]/gi, c => {
            const base = c <= 'Z' ? 65 : 97;
            return String.fromCharCode((c.charCodeAt(0) - base + 13) % 26 + base);
        });
        const caesar = (s, n) => s.replace(/[a-z]/gi, c => {
            const base = c <= 'Z' ? 65 : 97;
            return String.fromCharCode((c.charCodeAt(0) - base + n % 26 + 26) % 26 + base);
        });

        const table = {
            base64: { enc: b64encode, dec: b64decode },
            url: { enc: encodeURIComponent, dec: decodeURIComponent },
            hex: { enc: s => bytesToHex(toBytes(s)), dec: hexDecode },
            binary: { enc: s => bytesToBin(toBytes(s)), dec: binDecode },
            html: { enc: htmlEncode, dec: htmlDecode },
            rot13: { enc: rot13, dec: rot13 },
            caesar: {
                enc: s => caesar(s, Number(shift && shift.value) || 3),
                dec: s => caesar(s, -(Number(shift && shift.value) || 3))
            }
        };

        function run(kind) {
            out.value = '';
            try {
                const spec = table[mode.value] || table.base64;
                out.value = spec[kind](input.value);
                setMsg(msg, 'Done.', 'ok');
            } catch (err) {
                setMsg(msg, 'Invalid input for this format.', 'err');
            }
        }

        if (encBtn) encBtn.addEventListener('click', () => run('enc'));
        if (decBtn) decBtn.addEventListener('click', () => run('dec'));
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(out.value));
    })();

    // ── QR generator ────────────────────────────────────────
    (function initQr() {
        const input = $('qrInput'), size = $('qrSize'), btn = $('qrBtn'), box = $('qrBox'), dl = $('qrDownload'), msg = $('qrMsg');
        if (!input) return;
        let libPromise = null;

        function loadLib() {
            if (window.QRCode) return Promise.resolve();
            if (libPromise) return libPromise;
            libPromise = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
                s.onload = () => resolve();
                s.onerror = () => reject(new Error('QR library could not be loaded'));
                document.head.appendChild(s);
            });
            return libPromise;
        }

        async function go() {
            const textValue = input.value.trim();
            if (!textValue) {
                if (msg) setMsg(msg, 'Enter text or a URL first.', 'err');
                return;
            }
            if (msg) setMsg(msg, 'Generating…');
            try {
                await loadLib();
                const px = Number(size.value) || 360;
                box.innerHTML = '';
                dl.style.display = 'none';
                new window.QRCode(box, {
                    text: textValue,
                    width: px,
                    height: px,
                    colorDark: '#0b0f17',
                    colorLight: '#ffffff',
                    correctLevel: window.QRCode.CorrectLevel.M
                });
                const canvas = box.querySelector('canvas');
                if (canvas) {
                    dl.href = canvas.toDataURL('image/png');
                    dl.style.display = 'inline-flex';
                }
                if (msg) setMsg(msg, '', '');
            } catch (err) {
                if (msg) setMsg(msg, err.message || 'QR generation failed', 'err');
            }
        }

        btn.addEventListener('click', go);
    })();

    // ── Timestamp converter ─────────────────────────────────
    (function initTimestamp() {
        const input = $('tsInput'), btn = $('tsBtn'), nowBtn = $('tsNow'), out = $('tsOut');
        if (!input) return;

        function relative(d) {
            const diff = d.getTime() - Date.now();
            const abs = Math.abs(diff);
            const units = [[31536e6, 'year'], [2592e6, 'month'], [6048e5, 'week'], [864e5, 'day'], [36e5, 'hour'], [6e4, 'minute'], [1e3, 'second']];
            for (const [ms, name] of units) {
                if (abs >= ms) {
                    const n = Math.round(abs / ms);
                    return (diff < 0 ? n + ' ' + name + (n > 1 ? 's' : '') + ' ago' : 'in ' + n + ' ' + name + (n > 1 ? 's' : ''));
                }
            }
            return 'just now';
        }

        function convert(raw) {
            const val = String(raw).trim();
            if (!val) return;
            let d;
            if (/^-?\d+$/.test(val)) {
                const n = Number(val);
                d = new Date(Math.abs(n) >= 1e12 ? n : n * 1000);
            } else {
                d = new Date(val);
                if (isNaN(d.getTime())) d = new Date(val.replace(' ', 'T'));
            }
            if (isNaN(d.getTime())) {
                out.innerHTML = '<div class="kv-item wide"><dt>Error</dt><dd>Could not parse that value.</dd></div>';
                return;
            }
            kv(out, [
                ['Input', val],
                ['Unix (seconds)', Math.floor(d.getTime() / 1000)],
                ['Unix (milliseconds)', d.getTime()],
                ['ISO 8601 (UTC)', d.toISOString()],
                ['Local time', d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' })],
                ['UTC time', d.toUTCString()],
                ['Day of week', d.toLocaleDateString(undefined, { weekday: 'long' })],
                ['Relative', relative(d)]
            ]);
        }

        btn.addEventListener('click', () => convert(input.value));
        input.addEventListener('keydown', e => { if (e.key === 'Enter') convert(input.value); });
        nowBtn.addEventListener('click', () => {
            input.value = Math.floor(Date.now() / 1000);
            convert(input.value);
        });

        input.value = Math.floor(Date.now() / 1000);
        convert(input.value);
    })();

    // ── Tech stack detector ─────────────────────────────────
    (function initTech() {
        const input = $('techInput'), btn = $('techBtn'), out = $('techOut'), msg = $('techMsg');
        if (!input) return;

        const SIGNATURES = [
            ['Next.js', 'Frontend', /__NEXT_DATA__|\/_next\//i],
            ['Nuxt', 'Frontend', /__NUXT__|\/_nuxt\//i],
            ['Gatsby', 'Frontend', /___gatsby|gatsby-/i],
            ['React', 'Frontend', /data-reactroot|react-dom|react\.production/i],
            ['Vue.js', 'Frontend', /vue(\.global|\.min)?\.js|__vue__|v-cloak/i],
            ['Angular', 'Frontend', /ng-version|angular(\.min)?\.js/i],
            ['Svelte', 'Frontend', /svelte/i],
            ['Alpine.js', 'Frontend', /x-data=|alpinejs/i],
            ['htmx', 'Frontend', /htmx(\.min)?\.js/i],
            ['jQuery', 'Frontend', /jquery(-\d|\.min)?\.js/i],
            ['Bootstrap', 'Frontend', /bootstrap(\.min)?\.(css|js)/i],
            ['Tailwind CSS', 'Frontend', /tailwindcss|tailwind\.min\.css/i],
            ['Font Awesome', 'Frontend', /font-?awesome/i],
            ['Google Fonts', 'Frontend', /fonts\.googleapis\.com/i],
            ['WordPress', 'CMS / Platform', /wp-content|wp-includes|wp-json/i],
            ['WooCommerce', 'CMS / Platform', /woocommerce/i],
            ['Shopify', 'CMS / Platform', /cdn\.shopify\.com|shopify\.theme/i],
            ['Wix', 'CMS / Platform', /wixstatic|parastorage/i],
            ['Squarespace', 'CMS / Platform', /squarespace/i],
            ['Webflow', 'CMS / Platform', /webflow/i],
            ['Drupal', 'CMS / Platform', /drupal/i],
            ['Joomla', 'CMS / Platform', /joomla/i],
            ['Magento', 'CMS / Platform', /magento|mage\/cookies/i],
            ['PrestaShop', 'CMS / Platform', /prestashop/i],
            ['Ghost', 'CMS / Platform', /ghost(\.min)?\.js|ghost\.org/i],
            ['PHP', 'Backend', /\.php/i],
            ['Laravel', 'Backend', /csrf-token|laravel/i],
            ['ASP.NET', 'Backend', /__viewstate|aspnet/i],
            ['Django', 'Backend', /csrfmiddlewaretoken|django/i],
            ['Ruby on Rails', 'Backend', /authenticity_token|rails/i],
            ['Cloudflare', 'CDN / Hosting', /cdnjs\.cloudflare\.com|cloudflareinsights|cloudflare\.com/i],
            ['jsDelivr', 'CDN / Hosting', /cdn\.jsdelivr\.net/i],
            ['unpkg', 'CDN / Hosting', /unpkg\.com/i],
            ['Netlify', 'CDN / Hosting', /netlify/i],
            ['Vercel', 'CDN / Hosting', /vercel|_vercel/i],
            ['Amazon S3', 'CDN / Hosting', /s3\.amazonaws\.com/i],
            ['CloudFront', 'CDN / Hosting', /cloudfront\.net/i],
            ['Google Analytics', 'Analytics', /googletagmanager|gtag\(|google-analytics\.com/i],
            ['Facebook Pixel', 'Analytics', /fbevents\.js|fbq\(/i],
            ['Hotjar', 'Analytics', /hotjar/i],
            ['Microsoft Clarity', 'Analytics', /clarity\.ms/i],
            ['Plausible', 'Analytics', /plausible\.io/i],
            ['Matomo', 'Analytics', /matomo|piwik/i],
            ['Google reCAPTCHA', 'Security', /recaptcha/i],
            ['hCaptcha', 'Security', /hcaptcha/i],
            ['Cloudflare Turnstile', 'Security', /turnstile/i],
            ['Sentry', 'Security', /sentry/i],
            ['Stripe', 'Payments', /js\.stripe\.com/i],
            ['PayPal', 'Payments', /paypal/i]
        ];

        function add(map, cat, name) {
            if (!map[cat]) map[cat] = [];
            if (!map[cat].includes(name)) map[cat].push(name);
        }

        function render(map) {
            const order = ['Frontend', 'CMS / Platform', 'Backend', 'CDN / Hosting', 'Email & DNS', 'Analytics', 'Security', 'Payments'];
            out.innerHTML = order.filter(cat => map[cat] && map[cat].length).map(cat =>
                `<div class="tech-group"><h4>${esc(cat)}</h4><div class="tech-chips">` +
                map[cat].map(n => `<span class="tech-chip">${esc(n)}</span>`).join('') +
                '</div></div>'
            ).join('');
        }

        function dnsFindings(host, dns, map) {
            const ns = (dns.ns || []).join(' ').toLowerCase();
            const mx = (dns.mx || []).join(' ').toLowerCase();
            const txt = (dns.txt || []).join(' ').toLowerCase();

            if (/cloudflare/.test(ns)) add(map, 'CDN / Hosting', 'Cloudflare DNS');
            else if (/awsdns/.test(ns)) add(map, 'CDN / Hosting', 'AWS Route 53');
            else if (/googledomains|google\.com/.test(ns)) add(map, 'CDN / Hosting', 'Google Cloud DNS');
            else if (/azure-dns/.test(ns)) add(map, 'CDN / Hosting', 'Azure DNS');
            else if (/nsone/.test(ns)) add(map, 'CDN / Hosting', 'NS1');
            else if (/domaincontrol\.com/.test(ns)) add(map, 'CDN / Hosting', 'GoDaddy DNS');

            if (/google\.com|googlemail/.test(mx)) add(map, 'Email & DNS', 'Google Workspace');
            else if (/outlook\.com|microsoft/.test(mx)) add(map, 'Email & DNS', 'Microsoft 365');
            else if (/zoho/.test(mx)) add(map, 'Email & DNS', 'Zoho Mail');
            else if (/yandex/.test(mx)) add(map, 'Email & DNS', 'Yandex Mail');
            else if (/pphosted|proofpoint/.test(mx)) add(map, 'Email & DNS', 'Proofpoint');
            else if (/mimecast/.test(mx)) add(map, 'Email & DNS', 'Mimecast');

            if (/google-site-verification/.test(txt)) add(map, 'Email & DNS', 'Google Search Console');
            if (/ms=ms\d+/.test(txt)) add(map, 'Email & DNS', 'Microsoft 365 verification');
            if (/v=spf1/.test(txt)) add(map, 'Email & DNS', 'SPF configured');
            if (/amazonses/.test(txt)) add(map, 'Email & DNS', 'Amazon SES');
            if (/sendgrid/.test(txt)) add(map, 'Email & DNS', 'SendGrid');
            if (/mailchimp/.test(txt)) add(map, 'Email & DNS', 'Mailchimp');
            if (dns.ns && dns.ns.length) add(map, 'Email & DNS', dns.ns.length + ' name servers');

            const h = host.toLowerCase();
            if (/\.github\.io$/.test(h)) add(map, 'CDN / Hosting', 'GitHub Pages');
            else if (/\.netlify\.app$/.test(h)) add(map, 'CDN / Hosting', 'Netlify');
            else if (/\.vercel\.app$/.test(h)) add(map, 'CDN / Hosting', 'Vercel');
            else if (/\.pages\.dev$/.test(h)) add(map, 'CDN / Hosting', 'Cloudflare Pages');
        }

        async function dnsRecords(host) {
            const q = type => fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`, 10000)
                .catch(() => ({ Answer: [] }));
            const [ns, mx, txt] = await Promise.all([q('NS'), q('MX'), q('TXT')]);
            return {
                ns: (ns.Answer || []).map(r => r.data),
                mx: (mx.Answer || []).map(r => r.data.replace(/^\d+\s+/, '')),
                txt: (txt.Answer || []).map(r => r.data)
            };
        }

        async function fetchHtml(url) {
            const attempts = [
                url,
                'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url),
                'https://api.allorigins.win/raw?url=' + encodeURIComponent(url),
                'https://corsproxy.io/?url=' + encodeURIComponent(url)
            ].map(src => fetchWithTimeout(src, {}, 12000).then(async res => {
                if (!res.ok) throw new Error('status ' + res.status);
                const text = await res.text();
                if (text && text.length > 200 && /<[a-z]/i.test(text)) return text;
                throw new Error('empty');
            }));
            try { return await Promise.any(attempts); } catch (e) { return ''; }
        }

        async function scan() {
            let raw = input.value.trim();
            if (!raw) return setMsg(msg, 'Enter a site URL.', 'err');
            if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
            let url;
            try { url = new URL(raw); } catch (e) { return setMsg(msg, 'That URL is not valid.', 'err'); }
            const host = url.hostname;

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Fetching page source and DNS records…');

            const map = {};
            try {
                const [html, dns] = await Promise.all([fetchHtml(url.toString()), dnsRecords(host)]);
                dnsFindings(host, dns, map);

                if (html) {
                    const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i);
                    if (generator) add(map, 'CMS / Platform', generator[1].slice(0, 40));
                    SIGNATURES.forEach(([name, cat, re]) => { if (re.test(html)) add(map, cat, name); });
                }

                const count = Object.values(map).reduce((n, arr) => n + arr.length, 0);
                render(map);
                if (!count) {
                    setMsg(msg, 'No signatures matched. The site may be a custom stack or behind a strict proxy.', '');
                } else if (!html) {
                    setMsg(msg, 'Page source could not be fetched (proxy blocked); showing DNS-only findings.', '');
                } else {
                    setMsg(msg, count + ' technology signal(s) detected. Results are indicative.', 'ok');
                }
            } catch (err) {
                setMsg(msg, 'Scan failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', scan);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') scan(); });
    })();

    // ── Subdomain finder ────────────────────────────────────
    (function initSubdomains() {
        const input = $('subInput'), btn = $('subBtn'), out = $('subOut'), msg = $('subMsg'), bar = $('subBar');
        if (!input) return;
        const WORDS = [
            'www', 'mail', 'webmail', 'smtp', 'imap', 'pop', 'ftp', 'cpanel', 'whm', 'webdisk',
            'autodiscover', 'autoconfig', 'ns1', 'ns2', 'dns', 'vpn', 'remote', 'portal', 'admin',
            'administrator', 'api', 'app', 'apps', 'dev', 'development', 'staging', 'stage', 'test',
            'testing', 'beta', 'demo', 'blog', 'shop', 'store', 'cdn', 'static', 'assets', 'img',
            'images', 'media', 'video', 'download', 'files', 'docs', 'wiki', 'support', 'help',
            'status', 'git', 'gitlab', 'jenkins', 'ci', 'build', 'db', 'sql', 'mysql', 'mongo',
            'redis', 'backup', 'old', 'new', 'm', 'mobile', 'secure', 'login', 'sso', 'auth', 'mx'
        ];

        async function resolve(host, type) {
            try {
                const d = await fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`, 8000);
                return (d.Answer || []).filter(r => r.type === 1).map(r => r.data);
            } catch (e) {
                return [];
            }
        }

        async function go() {
            const domain = hostOnly(input.value);
            if (!domain || !domain.includes('.')) return setMsg(msg, 'Enter a root domain like example.com.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            if (bar) bar.style.width = '0';
            setMsg(msg, 'Checking for wildcard DNS…');

            try {
                const wildcard = await resolve('x9f3k2q.' + domain, 'A');
                const found = [];
                let done = 0;
                const queue = WORDS.slice();

                async function worker() {
                    while (queue.length) {
                        const word = queue.shift();
                        const ips = await resolve(word + '.' + domain, 'A');
                        if (ips.length) found.push({ host: word + '.' + domain, ips });
                        done++;
                        if (bar) bar.style.width = Math.round((done / WORDS.length) * 100) + '%';
                        setMsg(msg, `Resolved ${done}/${WORDS.length} hostnames…`);
                        await new Promise(r => setTimeout(r, 40));
                    }
                }

                await Promise.all([worker(), worker(), worker(), worker()]);
                found.sort((a, b) => a.host.localeCompare(b.host));

                if (found.length) {
                    out.innerHTML = '<table class="dns-table"><thead><tr><th>Host</th><th>IPv4</th></tr></thead><tbody>' +
                        found.map(f => `<tr><td>${esc(f.host)}</td><td>${esc(f.ips.join(', '))}</td></tr>`).join('') +
                        '</tbody></table>';
                }

                if (wildcard.length) {
                    setMsg(msg, `Wildcard DNS detected (*.${domain} → ${wildcard[0]}). Results may include wildcard answers and need verification.`, 'err');
                } else if (found.length) {
                    setMsg(msg, `${found.length} hostname(s) responded. Passive sources such as certificate transparency can reveal more.`, 'ok');
                } else {
                    setMsg(msg, 'No common subdomains resolved. Try a passive source for deeper coverage.', '');
                }
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── JWT decoder ─────────────────────────────────────────
    (function initJwt() {
        const input = $('jwtInput'), btn = $('jwtBtn'), clear = $('jwtClear'), out = $('jwtOut'), msg = $('jwtMsg');
        if (!input) return;

        function b64url(s) {
            let v = s.replace(/-/g, '+').replace(/_/g, '/');
            while (v.length % 4) v += '=';
            const bin = atob(v);
            return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
        }

        function block(title, obj) {
            return `<div class="jwt-block"><h4>${esc(title)}</h4><pre>${esc(JSON.stringify(obj, null, 2))}</pre></div>`;
        }

        function decode() {
            const token = input.value.trim();
            out.innerHTML = '';
            if (!token) return setMsg(msg, 'Paste a JWT first.', 'err');
            const parts = token.split('.');
            if (parts.length < 2) return setMsg(msg, 'This does not look like a JWT.', 'err');

            try {
                const header = JSON.parse(b64url(parts[0]));
                const payload = JSON.parse(b64url(parts[1]));
                let status = '';
                if (payload.exp) {
                    const exp = new Date(payload.exp * 1000);
                    const expired = Date.now() >= payload.exp * 1000;
                    status = `<span class="jwt-status ${expired ? 'expired' : 'valid'}">${expired ? 'Expired' : 'Valid until'} ${esc(exp.toLocaleString())}</span>`;
                }
                out.innerHTML = status + block('Header', header) + block('Payload', payload) +
                    (parts[2] ? `<p class="tool-note">Signature present (${esc(parts[2].slice(0, 12))}…). It has not been verified.</p>` : '<p class="tool-note">No signature segment.</p>');
                setMsg(msg, 'Decoded locally. Never treat an unverified token as trusted.', 'ok');
            } catch (err) {
                setMsg(msg, 'Could not decode this token: invalid base64url or JSON.', 'err');
            }
        }

        btn.addEventListener('click', decode);
        if (clear) clear.addEventListener('click', () => { input.value = ''; out.innerHTML = ''; setMsg(msg, ''); });
    })();

    // ── AES encrypt / decrypt ───────────────────────────────
    (function initAes() {
        const input = $('aesInput'), output = $('aesOutput'), pw = $('aesPassword'), msg = $('aesMsg');
        const encBtn = $('aesEncrypt'), decBtn = $('aesDecrypt'), copyBtn = $('aesCopy');
        if (!input) return;

        const enc = new TextEncoder();
        const dec = new TextDecoder();
        const ITER = 150000;

        const toB64 = bytes => {
            let bin = '';
            for (const b of bytes) bin += String.fromCharCode(b);
            return btoa(bin);
        };
        const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

        async function deriveKey(password, salt) {
            const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
            return crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
                base,
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt', 'decrypt']
            );
        }

        async function encrypt() {
            const text = input.value;
            const password = pw.value;
            if (!text) return setMsg(msg, 'Enter text to encrypt.', 'err');
            if (!password) return setMsg(msg, 'Enter a password.', 'err');
            if (!crypto.subtle) return setMsg(msg, 'Web Crypto is unavailable in this context.', 'err');
            try {
                const salt = crypto.getRandomValues(new Uint8Array(16));
                const iv = crypto.getRandomValues(new Uint8Array(12));
                const key = await deriveKey(password, salt);
                const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
                output.value = `v1:${toB64(salt)}:${toB64(iv)}:${toB64(new Uint8Array(ct))}`;
                setMsg(msg, 'Encrypted. Store the payload and password separately.', 'ok');
            } catch (err) {
                setMsg(msg, 'Encryption failed: ' + (err.message || err), 'err');
            }
        }

        async function decrypt() {
            const payload = input.value.trim();
            const password = pw.value;
            if (!payload) return setMsg(msg, 'Paste a v1:… payload to decrypt.', 'err');
            if (!password) return setMsg(msg, 'Enter the password used to encrypt.', 'err');
            try {
                const parts = payload.split(':');
                if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unrecognized payload format');
                const salt = fromB64(parts[1]);
                const iv = fromB64(parts[2]);
                const ct = fromB64(parts[3]);
                const key = await deriveKey(password, salt);
                const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
                output.value = dec.decode(plain);
                setMsg(msg, 'Decrypted successfully.', 'ok');
            } catch (err) {
                setMsg(msg, 'Decryption failed — wrong password or corrupted payload.', 'err');
            }
        }

        encBtn.addEventListener('click', encrypt);
        decBtn.addEventListener('click', decrypt);
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(output.value));
    })();


    // ════════════════════════════════════════════════════════
    //  TOOLBOX v2 — recon, OSINT, ciphers, developer utilities
    // ════════════════════════════════════════════════════════

    // ── Shared helpers ──────────────────────────────────────
    async function doh(name, type) {
        const url = `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;
        const res = await fetchWithTimeout(url, { headers: { Accept: 'application/dns-json' } }, 10000);
        if (!res.ok) throw httpError(res);
        return res.json();
    }

    // ── Sandbox runners: Wandbox first, Piston fallback ─────
    const WANDBOX_PREF = {
        javascript: [/^nodejs-\d/],
        typescript: [/^typescript-\d/],
        python: [/^cpython-3\.\d+\.\d+$/],
        java: [/^openjdk-jdk-\d/],
        c: [/^gcc-\d+\.\d+\.\d+-c$/],
        cpp: [/^gcc-\d+\.\d+\.\d+$/],
        csharp: [/^mono-\d/],
        go: [/^go-\d/],
        rust: [/^rust-\d/],
        php: [/^php-\d/],
        ruby: [/^ruby-\d/],
        swift: [/^swift-\d/],
        bash: [/^bash$/],
        lua: [/^lua-\d/],
        perl: [/^perl-\d/],
        r: [/^r-\d/],
        haskell: [/^ghc-\d/],
        elixir: [/^elixir-\d/],
        scala: [/^scala-3/],
        pascal: [/^fpc-\d/],
        groovy: [/^groovy-\d/],
        nim: [/^nim-\d/]
    };
    let wandboxCompilers = null;

    async function wandboxCompiler(language) {
        const prefs = WANDBOX_PREF[language];
        if (!prefs) return null;
        if (!wandboxCompilers) {
            try {
                const res = await fetchWithTimeout('https://wandbox.org/api/list.json', { headers: { Accept: 'application/json' } }, 12000);
                const list = await res.json();
                wandboxCompilers = Array.isArray(list) ? list.map(c => c.name) : [];
            } catch (e) {
                wandboxCompilers = [];
            }
        }
        for (const re of prefs) {
            const hit = wandboxCompilers.find(n => re.test(n));
            if (hit) return hit;
        }
        return null;
    }

    const PISTON_LANG = { cpp: 'c++' };
    const PISTON_FILE = {
        java: 'Main.java', csharp: 'main.cs', c: 'main.c', cpp: 'main.cpp',
        go: 'main.go', rust: 'main.rs', swift: 'main.swift', kotlin: 'main.kt',
        pascal: 'main.pas', haskell: 'main.hs', scala: 'Main.scala', dart: 'main.dart'
    };

    async function pistonRunRaw(language, code) {
        const lang = PISTON_LANG[language] || language;
        const name = PISTON_FILE[language] || 'main';
        const res = await fetchWithTimeout('https://emkc.org/api/v2/piston/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                language: lang,
                version: '*',
                files: [{ name, content: code }],
                compile_timeout: 10000,
                run_timeout: 8000
            })
        }, 20000);
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error((data && data.message) || ('Sandbox HTTP ' + res.status));
        return { backend: 'piston', data };
    }

    async function pistonRun(language, code) {
        const compiler = await wandboxCompiler(language);
        if (compiler) {
            const res = await fetchWithTimeout('https://wandbox.org/api/compile.json', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ compiler, code })
            }, 30000);
            const data = await res.json().catch(() => null);
            if (!res.ok || !data) throw new Error((data && data.error) || ('Wandbox HTTP ' + res.status));
            return { backend: 'wandbox', data };
        }
        return pistonRunRaw(language, code);
    }

    function pistonText(result) {
        if (result && result.backend === 'wandbox') {
            const d = result.data || {};
            const parts = [];
            if (d.compiler_error) parts.push('[compile error]\n' + d.compiler_error);
            else if (d.compiler_output && !d.program_output) parts.push('[compiler]\n' + d.compiler_output);
            if (d.program_output) parts.push(d.program_output);
            if (d.program_error) parts.push('[stderr]\n' + d.program_error);
            const exit = d.status === '0' ? '0' : (d.status || '?');
            parts.push('[exit ' + exit + ']');
            return parts.join('\n').trim() || '(no output)';
        }
        const data = result && result.data ? result.data : result;
        const parts = [];
        if (data.compile && (data.compile.stdout || data.compile.stderr || data.compile.output)) {
            if (data.compile.output && !data.compile.stdout && !data.compile.stderr) {
                parts.push('[compile]\n' + data.compile.output);
            }
            if (data.compile.stdout) parts.push('[compile stdout]\n' + data.compile.stdout);
            if (data.compile.stderr) parts.push('[compile stderr]\n' + data.compile.stderr);
        }
        if (data.run) {
            if (data.run.stdout) parts.push(data.run.stdout);
            if (data.run.stderr) parts.push('[stderr]\n' + data.run.stderr);
            parts.push('[exit ' + data.run.code + ']');
        }
        return parts.join('\n').trim() || '(no output)';
    }

    function linkPill(label, url, icon) {
        return `<a class="pill-link" href="${esc(url)}" target="_blank" rel="noopener">
            <i class="fas ${icon || 'fa-arrow-up-right-from-square'}"></i>${esc(label)}</a>`;
    }

    function osintItem(name, url, opts) {
        const o = opts || {};
        return `<a class="osint-item" href="${esc(url)}" target="_blank" rel="noopener">
            <span class="oi-icon"><i class="${o.brand ? 'fab' : 'fas'} ${o.icon || 'fa-link'}"></i></span>
            <span class="oi-body"><span class="oi-name">${esc(name)}</span>
            <span class="oi-sub">${esc(o.sub || 'Open profile')}</span></span>
            ${o.badge ? `<span class="oi-badge ${o.badgeClass || ''}">${esc(o.badge)}</span>` : '<i class="fas fa-arrow-up-right-from-square oi-go"></i>'}
        </a>`;
    }

    // ── IP / host geolocation ───────────────────────────────
    (function initIpLookup() {
        const input = $('ipLookInput'), btn = $('ipLookBtn'), out = $('ipLookOut'), msg = $('ipLookMsg');
        if (!btn) return;
        async function run() {
            const q = input.value.trim();
            if (!q) return setMsg(msg, 'Enter an IP address or hostname.', 'err');
            busy(btn, true);
            setMsg(msg, 'Looking up…');
            try {
                const d = await fetchJSON('https://ipwho.is/' + encodeURIComponent(q));
                if (!d.success) throw new Error(d.message || 'Lookup failed');
                kv(out, [
                    ['IP', d.ip, 1],
                    ['Type', d.type],
                    ['Continent', d.continent],
                    ['Country', `${d.country} ${d.flag && d.flag.emoji ? d.flag.emoji : ''} (${d.country_code || ''})`],
                    ['Region', d.region],
                    ['City', d.city],
                    ['Postal', d.postal],
                    ['Coordinates', d.latitude + ', ' + d.longitude],
                    ['ISP', d.connection && d.connection.isp, 1],
                    ['Organisation', d.connection && d.connection.org],
                    ['ASN', d.connection && d.connection.asn],
                    ['Timezone', d.timezone && d.timezone.id],
                    ['Local time', d.timezone && d.timezone.current_time],
                    ['Map', `https://www.google.com/maps?q=${d.latitude},${d.longitude}`]
                ]);
                setMsg(msg, 'Indicative geolocation — VPNs and mobile carriers distort results.', 'ok');
            } catch (err) {
                setMsg(msg, 'Lookup failed: ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── SSL / certificate transparency ──────────────────────
    (function initSsl() {
        const input = $('sslInput'), btn = $('sslBtn'), out = $('sslOut'), sum = $('sslSummary'), msg = $('sslMsg');
        if (!btn) return;
        async function run() {
            const host = hostOnly(input.value);
            if (!host) return setMsg(msg, 'Enter a domain.', 'err');
            busy(btn, true);
            setMsg(msg, 'Querying certificate-transparency logs…');
            out.innerHTML = ''; sum.innerHTML = '';
            try {
                const url = `https://crt.sh/?q=${encodeURIComponent('%25.' + host)}&output=json&exclude=expired&deduplicate=Y`;
                const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 25000);
                if (!res.ok) throw httpError(res);
                const rows = await res.json();
                if (!Array.isArray(rows) || !rows.length) {
                    setMsg(msg, 'No public certificates found.', 'warn');
                    return;
                }
                const names = new Set();
                rows.forEach(r => String(r.name_value || '').split(/\n/).forEach(n => { if (n) names.add(n.replace(/^\*\./, 'wildcard.')); }));
                const sorted = rows.slice().sort((a, b) => new Date(b.not_after) - new Date(a.not_after));
                kv(sum, [
                    ['Matched certificates', rows.length, 1],
                    ['Unique names', names.size, 1],
                    ['Newest expiry', new Date(sorted[0].not_after).toLocaleDateString()],
                    ['Oldest expiry', new Date(sorted[sorted.length - 1].not_after).toLocaleDateString()]
                ]);
                const show = sorted.slice(0, 60);
                out.innerHTML = `<table class="dns-table"><thead><tr><th>Name</th><th>Issuer</th><th>Valid from</th><th>Valid to</th></tr></thead><tbody>${
                    show.map(r => `<tr><td>${esc(String(r.name_value || '').split('\n')[0])}</td>
                        <td>${esc(String(r.issuer_name || '').replace(/^.*?O=/, '').split(',')[0])}</td>
                        <td>${esc(new Date(r.not_before).toLocaleDateString())}</td>
                        <td>${esc(new Date(r.not_after).toLocaleDateString())}</td></tr>`).join('')
                }</tbody></table>`;
                setMsg(msg, rows.length > show.length ? `Showing the ${show.length} newest of ${rows.length} results.` : 'Certificate records loaded.', 'ok');
            } catch (err) {
                setMsg(msg, 'Certificate lookup failed: ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── HTTP headers + security score ───────────────────────
    (function initHeaders() {
        const input = $('headersInput'), btn = $('headersBtn'), out = $('headersOut'), score = $('headersScore'), msg = $('headersMsg');
        if (!btn) return;
        const CHECKS = [
            ['strict-transport-security', 'HSTS'],
            ['content-security-policy', 'CSP'],
            ['x-frame-options', 'Frame options'],
            ['x-content-type-options', 'No-sniff'],
            ['referrer-policy', 'Referrer policy'],
            ['permissions-policy', 'Permissions policy']
        ];
        async function run() {
            const host = hostOnly(input.value);
            if (!host) return setMsg(msg, 'Enter a URL or domain.', 'err');
            busy(btn, true);
            setMsg(msg, 'Fetching headers…');
            out.innerHTML = ''; score.innerHTML = '';
            try {
                const res = await fetchWithTimeout(`https://api.hackertarget.com/httpheaders/?q=${encodeURIComponent(host)}`, {}, 15000);
                const text = (await res.text()).trim();
                if (!text || /error|exceeded|invalid/i.test(text) && !text.includes(':')) {
                    throw new Error(text.split('\n')[0].slice(0, 120));
                }
                const pairs = [];
                text.split(/\r?\n/).forEach(line => {
                    const i = line.indexOf(':');
                    if (i > 0) pairs.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
                });
                if (!pairs.length) throw new Error('No headers parsed');
                const map = Object.fromEntries(pairs.map(p => [p[0].toLowerCase(), p[1]]));
                let present = 0;
                score.innerHTML = CHECKS.map(([h, label]) => {
                    const ok = !!map[h] || (h === 'x-frame-options' && /frame-ancestors/i.test(map['content-security-policy'] || ''));
                    if (ok) present++;
                    return `<span class="score-pill ${ok ? 'ok' : 'missing'}"><i class="fas ${ok ? 'fa-check' : 'fa-xmark'}"></i>${label}</span>`;
                }).join('') + `<span class="score-pill total">${present}/${CHECKS.length} protections</span>`;
                out.innerHTML = `<table class="dns-table"><thead><tr><th>Header</th><th>Value</th></tr></thead><tbody>${
                    pairs.map(([k, v]) => `<tr><td class="type">${esc(k)}</td><td style="word-break:break-all;">${esc(v)}</td></tr>`).join('')
                }</tbody></table>`;
                setMsg(msg, present >= 5 ? 'Strong baseline. Verify values manually — presence alone is not enough.' : 'Some common protections are missing.', present >= 5 ? 'ok' : 'warn');
            } catch (err) {
                setMsg(msg, 'Header check failed (public API limits or blocked host): ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── Wayback machine ─────────────────────────────────────
    (function initWayback() {
        const input = $('wbInput'), btn = $('wbBtn'), out = $('wbOut'), list = $('wbList'), msg = $('wbMsg');
        if (!btn) return;
        async function run() {
            const host = hostOnly(input.value);
            if (!host) return setMsg(msg, 'Enter a domain.', 'err');
            busy(btn, true);
            setMsg(msg, 'Checking the Internet Archive…');
            out.innerHTML = ''; list.innerHTML = '';
            try {
                const avail = await fetchJSON('https://archive.org/wayback/available?url=' + encodeURIComponent(host));
                const snap = avail && avail.archived_snapshots && avail.archived_snapshots.closest;
                kv(out, [
                    ['Archived', snap ? 'Yes' : 'No snapshot found', 1],
                    ['Closest snapshot', snap ? new Date(snap.timestamp.replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6Z')).toLocaleString() : '—'],
                    ['Snapshot URL', snap ? snap.url : '—', 1]
                ]);
                try {
                    const cdx = await fetchJSON(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(host)}&output=json&limit=25&filter=statuscode:200&collapse=timestamp:6&fl=timestamp,original,statuscode,mimetype`);
                    const rows = (cdx || []).slice(1);
                    if (rows.length) {
                        list.innerHTML = `<table class="dns-table"><thead><tr><th>Captured</th><th>URL</th><th>Type</th></tr></thead><tbody>${
                            rows.map(r => `<tr><td>${esc(r[0].replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3 $4:$5'))}</td>
                                <td><a href="https://web.archive.org/web/${esc(r[0])}/${esc(r[1])}" target="_blank" rel="noopener">${esc(r[1])}</a></td>
                                <td>${esc(r[3] || r[2])}</td></tr>`).join('')
                        }</tbody></table>`;
                    }
                } catch (e) { /* CDX blocked — availability still useful */ }
                setMsg(msg, snap ? 'Open the snapshot above to view the archived page.' : 'The archive has no capture for this URL.', snap ? 'ok' : 'warn');
            } catch (err) {
                setMsg(msg, 'Archive lookup failed: ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── Username recon ──────────────────────────────────────
    (function initUsername() {
        const input = $('unInput'), btn = $('unBtn'), copyBtn = $('unCopy'), out = $('unOut'), msg = $('unMsg');
        if (!btn) return;
        const BRANDS = new Set(['fa-github','fa-gitlab','fa-reddit-alien','fa-twitter','fa-instagram','fa-facebook-f','fa-tiktok','fa-telegram','fa-youtube','fa-twitch','fa-pinterest','fa-medium','fa-steam','fa-stack-overflow','fa-dev','fa-behance','fa-dribbble','fa-soundcloud','fa-spotify','fa-docker','fa-npm','fa-python']);
        const SITES = [
            ['GitHub', 'fa-github', 'github', u => `https://github.com/${u}`, 'github'],
            ['GitLab', 'fa-gitlab', 'gitlab', u => `https://gitlab.com/${u}`, 'gitlab'],
            ['Reddit', 'fa-reddit-alien', 'reddit', u => `https://www.reddit.com/user/${u}`],
            ['X / Twitter', 'fa-twitter', 'twitter', u => `https://x.com/${u}`],
            ['Instagram', 'fa-instagram', 'instagram', u => `https://instagram.com/${u}`],
            ['Facebook', 'fa-facebook-f', 'facebook', u => `https://facebook.com/${u}`],
            ['TikTok', 'fa-tiktok', 'tiktok', u => `https://tiktok.com/@${u}`],
            ['Telegram', 'fa-telegram', 'telegram', u => `https://t.me/${u}`],
            ['YouTube', 'fa-youtube', 'youtube', u => `https://youtube.com/@${u}`],
            ['Twitch', 'fa-twitch', 'twitch', u => `https://twitch.tv/${u}`],
            ['Pinterest', 'fa-pinterest', 'pinterest', u => `https://pinterest.com/${u}`],
            ['Medium', 'fa-medium', 'medium', u => `https://medium.com/@${u}`],
            ['Keybase', 'fa-key', 'keybase', u => `https://keybase.io/${u}`],
            ['Steam', 'fa-steam', 'steam', u => `https://steamcommunity.com/id/${u}`],
            ['Roblox', 'fa-gamepad', 'roblox', u => `https://www.roblox.com/user.aspx?username=${u}`],
            ['Kaggle', 'fa-chart-line', 'kaggle', u => `https://kaggle.com/${u}`],
            ['HackerOne', 'fa-user-secret', 'hackerone', u => `https://hackerone.com/${u}`],
            ['Bugcrowd', 'fa-bug', 'bugcrowd', u => `https://bugcrowd.com/${u}`],
            ['TryHackMe', 'fa-shield-halved', 'tryhackme', u => `https://tryhackme.com/p/${u}`],
            ['Hack The Box', 'fa-cube', 'hackthebox', u => `https://app.hackthebox.com/users/${u}`],
            ['LeetCode', 'fa-code', 'leetcode', u => `https://leetcode.com/${u}`],
            ['Codeforces', 'fa-code-branch', 'codeforces', u => `https://codeforces.com/profile/${u}`],
            ['Stack Overflow', 'fa-stack-overflow', 'stackoverflow', u => `https://stackoverflow.com/users/filter?search=${u}`],
            ['DEV', 'fa-dev', 'dev', u => `https://dev.to/${u}`],
            ['Behance', 'fa-behance', 'behance', u => `https://behance.net/${u}`],
            ['Dribbble', 'fa-dribbble', 'dribbble', u => `https://dribbble.com/${u}`],
            ['SoundCloud', 'fa-soundcloud', 'soundcloud', u => `https://soundcloud.com/${u}`],
            ['Spotify', 'fa-spotify', 'spotify', u => `https://open.spotify.com/user/${u}`],
            ['Docker Hub', 'fa-docker', 'docker', u => `https://hub.docker.com/u/${u}`],
            ['npm', 'fa-npm', 'npm', u => `https://www.npmjs.com/~${u}`],
            ['PyPI', 'fa-python', 'python', u => `https://pypi.org/user/${u}`]
        ];
        let built = [];

        async function run() {
            const u = input.value.trim().replace(/^@/, '').replace(/[^a-zA-Z0-9._-]/g, '');
            if (!u) return setMsg(msg, 'Enter a username.', 'err');
            built = SITES.map(s => ({ name: s[0], url: s[3](u) }));
            out.innerHTML = SITES.map(s => osintItem(s[0], s[3](u), { icon: s[1], brand: BRANDS.has(s[1]) })).join('');
            setMsg(msg, 'Checking GitHub live…');
            try {
                const gh = await fetchJSON('https://api.github.com/users/' + encodeURIComponent(u));
                if (gh && gh.login) {
                    const item = out.querySelector('.osint-item');
                    if (item) item.insertAdjacentHTML('beforeend', `<span class="oi-badge found">Found</span>`);
                    setMsg(msg, `GitHub: ${gh.name || gh.login} · ${gh.public_repos} public repos.`, 'ok');
                }
            } catch (e) {
                setMsg(msg, 'Profile map built. GitHub check unavailable or user not found.', 'warn');
            }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
        copyBtn.addEventListener('click', () => {
            if (!built.length) return setMsg(msg, 'Build the map first.', 'warn');
            copyText(built.map(b => `${b.name}: ${b.url}`).join('\n'));
            setMsg(msg, 'Links copied.', 'ok');
        });
    })();

    // ── Email recon ─────────────────────────────────────────
    (function initEmail() {
        const input = $('emInput'), btn = $('emBtn'), out = $('emOut'), links = $('emLinks'), msg = $('emMsg');
        if (!btn) return;
        async function run() {
            const email = input.value.trim();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg(msg, 'Enter a valid email address.', 'err');
            busy(btn, true);
            setMsg(msg, 'Investigating…');
            out.innerHTML = ''; links.innerHTML = '';
            const local = email.split('@')[0], domain = email.split('@')[1].toLowerCase();
            const hash = window.md5 ? md5(email.toLowerCase()) : '';
            const rows = [
                ['Address', email, 1],
                ['Local part', local],
                ['Domain', domain],
                ['Gravatar hash', hash || 'md5 library blocked', 1],
                ['Gravatar avatar', hash ? `https://www.gravatar.com/avatar/${hash}?d=404&s=160` : '—', 1]
            ];
            try {
                const mx = await doh(domain, 'MX');
                const records = (mx.Answer || []).map(a => a.data).join(' · ') || 'No MX records (domain may not accept mail)';
                rows.push(['MX records', records, 1]);
                const txt = await doh(domain, 'TXT');
                const spf = (txt.Answer || []).map(a => a.data).find(d => /v=spf1/i.test(d));
                rows.push(['SPF', spf || 'Not found']);
                setMsg(msg, 'Email intel built. Treat every hit as a lead and verify manually.', 'ok');
            } catch (e) {
                setMsg(msg, 'Built with partial DNS info (lookup limited).', 'warn');
            }
            kv(out, rows);
            links.innerHTML = [
                ['Gravatar', 'https://gravatar.com/site/check/', 'fa-user-circle'],
                ['Have I Been Pwned', 'https://haveibeenpwned.com/account/' + encodeURIComponent(email), 'fa-shield-halved'],
                ['Google search', 'https://www.google.com/search?q=' + encodeURIComponent('"' + email + '"'), 'fa-magnifying-glass'],
                ['Bing search', 'https://www.bing.com/search?q=' + encodeURIComponent('"' + email + '"'), 'fa-magnifying-glass'],
                ['Epieos', 'https://epieos.com/?q=' + encodeURIComponent(email), 'fa-magnifying-glass-chart'],
                ['Hunter.io', 'https://hunter.io/email-verifier/' + encodeURIComponent(email), 'fa-crosshairs'],
                ['Have I Been Sold', 'https://haveibeensold.app/', 'fa-database'],
                ['IntelX', 'https://intelx.io/', 'fa-magnifying-glass'],
                ['DeHashed', 'https://www.dehashed.com/', 'fa-lock-open']
            ].map(l => linkPill(l[0], l[1], l[2])).join('');
            busy(btn, false);
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── Phone recon ─────────────────────────────────────────
    (function initPhone() {
        const input = $('phInput'), btn = $('phBtn'), out = $('phOut'), links = $('phLinks'), msg = $('phMsg');
        if (!btn) return;
        const DIAL = {
            '880': ['Bangladesh', 'BD'], '91': ['India', 'IN'], '92': ['Pakistan', 'PK'], '94': ['Sri Lanka', 'LK'],
            '971': ['UAE', 'AE'], '966': ['Saudi Arabia', 'SA'], '974': ['Qatar', 'QA'], '965': ['Kuwait', 'KW'],
            '973': ['Bahrain', 'BH'], '968': ['Oman', 'OM'], '90': ['Türkiye', 'TR'], '44': ['United Kingdom', 'GB'],
            '1': ['United States / Canada', 'US'], '61': ['Australia', 'AU'], '64': ['New Zealand', 'NZ'],
            '81': ['Japan', 'JP'], '82': ['South Korea', 'KR'], '86': ['China', 'CN'], '65': ['Singapore', 'SG'],
            '60': ['Malaysia', 'MY'], '62': ['Indonesia', 'ID'], '63': ['Philippines', 'PH'], '66': ['Thailand', 'TH'],
            '84': ['Vietnam', 'VN'], '49': ['Germany', 'DE'], '33': ['France', 'FR'], '39': ['Italy', 'IT'],
            '34': ['Spain', 'ES'], '31': ['Netherlands', 'NL'], '32': ['Belgium', 'BE'], '41': ['Switzerland', 'CH'],
            '46': ['Sweden', 'SE'], '47': ['Norway', 'NO'], '45': ['Denmark', 'DK'], '358': ['Finland', 'FI'],
            '48': ['Poland', 'PL'], '7': ['Russia / Kazakhstan', 'RU'], '27': ['South Africa', 'ZA'],
            '20': ['Egypt', 'EG'], '234': ['Nigeria', 'NG'], '254': ['Kenya', 'KE'], '55': ['Brazil', 'BR'],
            '52': ['Mexico', 'MX'], '54': ['Argentina', 'AR'], '56': ['Chile', 'CL'], '57': ['Colombia', 'CO']
        };
        const flag = iso => iso ? String.fromCodePoint(...[...iso].map(c => 127397 + c.charCodeAt(0))) : '';

        function parse(raw) {
            let digits = raw.replace(/\D/g, '');
            if (digits.startsWith('00')) digits = digits.slice(2);
            else if (digits.startsWith('0') && digits.length === 11) digits = '880' + digits.slice(1);
            let cc = '', info = null;
            for (let len = 3; len >= 1; len--) {
                const p = digits.slice(0, len);
                if (DIAL[p] && digits.length >= len + 6) { cc = p; info = DIAL[p]; break; }
            }
            return { digits, cc, info, national: cc ? digits.slice(cc.length) : digits };
        }

        function run() {
            const raw = input.value.trim();
            if (!raw) return setMsg(msg, 'Enter a phone number.', 'err');
            const p = parse(raw);
            if (!p.cc) return setMsg(msg, 'Could not infer a country code. Use international format (+880…).', 'warn');
            const e164 = '+' + p.digits;
            const pretty = `${e164.slice(0, p.cc.length + 1)} ${p.national.replace(/(\d{3,4})(?=\d)/g, '$1 ')}`.trim();
            kv(out, [
                ['Input', raw],
                ['E.164', e164, 1],
                ['Formatted', pretty, 1],
                ['Country code', '+' + p.cc],
                ['Country', `${p.info[1]} ${flag(p.info[1])} ${p.info[0]}`, 1],
                ['National number', p.national],
                ['Digits', String(p.digits.length)],
                ['WhatsApp', `https://wa.me/${p.digits}`, 1]
            ]);
            const enc = encodeURIComponent(e164);
            links.innerHTML = [
                ['Truecaller', 'https://www.truecaller.com/search/bd/' + encodeURIComponent(p.national), 'fa-address-card'],
                ['Sync.me', 'https://sync.me/search/?number=' + enc, 'fa-address-book'],
                ['NumLookup', 'https://www.numlookup.com/?number=' + enc, 'fa-phone'],
                ['Whitepages', 'https://www.whitepages.com/phone/' + encodeURIComponent(p.digits), 'fa-book'],
                ['Google', 'https://www.google.com/search?q=' + encodeURIComponent('"' + pretty + '"'), 'fa-magnifying-glass'],
                ['Bing', 'https://www.bing.com/search?q=' + encodeURIComponent('"' + pretty + '"'), 'fa-magnifying-glass']
            ].map(l => linkPill(l[0], l[1], l[2])).join('');
            setMsg(msg, 'Number parsed locally. Caller-ID hits are frequently wrong — verify before acting.', 'ok');
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── Breach check (HIBP) ─────────────────────────────────
    (function initBreach() {
        const email = $('brEmail'), key = $('brKey'), btn = $('brBtn'), out = $('brOut'), msg = $('brMsg');
        const pw = $('brPw'), pwBtn = $('brPwBtn'), pwMsg = $('brPwMsg');
        if (!btn) return;
        key.value = localStorage.getItem('sh_hibp_key') || '';

        async function run() {
            const addr = email.value.trim();
            const apiKey = key.value.trim();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return setMsg(msg, 'Enter a valid email address.', 'err');
            if (apiKey) localStorage.setItem('sh_hibp_key', apiKey);
            if (!apiKey) {
                setMsg(msg, 'No API key: opening public breach resources instead. Get a free key at haveibeenpwned.com/API/Key.', 'warn');
                out.innerHTML = `<div class="pill-links" style="padding:.6rem;">
                    ${linkPill('Have I Been Pwned', 'https://haveibeenpwned.com/account/' + encodeURIComponent(addr), 'fa-shield-halved')}
                    ${linkPill('LeakCheck', 'https://leakcheck.io/', 'fa-database')}
                    ${linkPill('DeHashed', 'https://www.dehashed.com/', 'fa-lock-open')}
                    ${linkPill('Intelligence X', 'https://intelx.io/', 'fa-magnifying-glass')}
                </div>`;
                return;
            }
            busy(btn, true);
            setMsg(msg, 'Querying Have I Been Pwned…');
            out.innerHTML = '';
            try {
                const res = await fetch(`https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(addr)}?truncateResponse=false`, {
                    headers: { 'hibp-api-key': apiKey, Accept: 'application/json' }
                });
                if (res.status === 404) {
                    setMsg(msg, 'Good news: no breaches found for this address.', 'ok');
                    return;
                }
                if (!res.ok) throw new Error('HIBP HTTP ' + res.status + (res.status === 401 ? ' (invalid key)' : ''));
                const data = await res.json();
                out.innerHTML = `<table class="dns-table"><thead><tr><th>Breach</th><th>Date</th><th>Accounts</th><th>Exposed data</th></tr></thead><tbody>${
                    data.map(b => `<tr><td><a href="https://haveibeenpwned.com/PwnedWebsites#${esc(b.Name)}" target="_blank" rel="noopener">${esc(b.Title || b.Name)}</a></td>
                        <td>${esc(b.BreachDate)}</td><td>${Number(b.PwnCount || 0).toLocaleString()}</td>
                        <td>${esc((b.DataClasses || []).join(', '))}</td></tr>`).join('')
                }</tbody></table>`;
                setMsg(msg, `${data.length} breach${data.length === 1 ? '' : 'es'} found. Change reused passwords now.`, 'warn');
            } catch (err) {
                setMsg(msg, 'Breach lookup failed: ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }

        async function checkPassword() {
            const value = pw.value;
            if (!value) return setMsg(pwMsg, 'Enter a password to check.', 'err');
            if (!crypto.subtle) return setMsg(pwMsg, 'Web Crypto unavailable here.', 'err');
            setMsg(pwMsg, 'Checking k-anonymity range…');
            try {
                const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(value));
                const hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
                const prefix = hex.slice(0, 5), suffix = hex.slice(5);
                const res = await fetchWithTimeout('https://api.pwnedpasswords.com/range/' + prefix, {}, 12000);
                if (!res.ok) throw httpError(res);
                const text = await res.text();
                const hit = text.split(/\r?\n/).map(l => l.split(':')).find(p => p[0] === suffix);
                const count = hit ? parseInt(hit[1], 10) : 0;
                if (count > 0) setMsg(pwMsg, `Exposed ${count.toLocaleString()} times. Do not use it anywhere.`, 'err');
                else setMsg(pwMsg, 'Not found in the Pwned Passwords corpus. That does not guarantee it is strong.', 'ok');
                pw.value = '';
            } catch (err) {
                setMsg(pwMsg, 'Password check failed: ' + (err.message || err), 'err');
            }
        }

        btn.addEventListener('click', run);
        pwBtn.addEventListener('click', checkPassword);
        pw.addEventListener('keydown', e => { if (e.key === 'Enter') checkPassword(); });
    })();

    // ── GitHub OSINT ────────────────────────────────────────
    (function initGithub() {
        const input = $('ghInput'), btn = $('ghBtn'), out = $('ghOut'), langs = $('ghLangs'), repos = $('ghRepos'), msg = $('ghMsg');
        if (!btn) return;
        async function run() {
            const user = input.value.trim().replace(/^@/, '');
            if (!user) return setMsg(msg, 'Enter a GitHub username.', 'err');
            busy(btn, true);
            setMsg(msg, 'Querying GitHub…');
            out.innerHTML = ''; langs.innerHTML = ''; repos.innerHTML = '';
            try {
                const [profile, repoList] = await Promise.all([
                    fetchJSON('https://api.github.com/users/' + encodeURIComponent(user)),
                    fetchJSON('https://api.github.com/users/' + encodeURIComponent(user) + '/repos?per_page=100&sort=updated')
                ]);
                kv(out, [
                    ['Login', profile.login],
                    ['Name', profile.name],
                    ['Company', profile.company],
                    ['Location', profile.location],
                    ['Bio', profile.bio, 1],
                    ['Public repos', profile.public_repos],
                    ['Followers / following', `${profile.followers} / ${profile.following}`],
                    ['Account created', new Date(profile.created_at).toLocaleDateString()],
                    ['Last update', new Date(profile.updated_at).toLocaleString()],
                    ['Profile', profile.html_url, 1]
                ]);
                const counts = {};
                repoList.forEach(r => { if (r.language) counts[r.language] = (counts[r.language] || 0) + 1; });
                langs.innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1])
                    .map(([l, n]) => `<span class="chip">${esc(l)} <b>${n}</b></span>`).join('');
                const top = repoList.slice().sort((a, b) => b.stargazers_count - a.stargazers_count).slice(0, 20);
                repos.innerHTML = `<table class="dns-table"><thead><tr><th>Repository</th><th>Language</th><th>Stars</th><th>Updated</th></tr></thead><tbody>${
                    top.map(r => `<tr><td><a href="${esc(r.html_url)}" target="_blank" rel="noopener">${esc(r.name)}</a></td>
                        <td>${esc(r.language || '—')}</td><td>${r.stargazers_count}</td>
                        <td>${esc(new Date(r.updated_at).toLocaleDateString())}</td></tr>`).join('')
                }</tbody></table>`;
                setMsg(msg, `Profile loaded · ${profile.public_repos} public repositories.`, 'ok');
            } catch (err) {
                setMsg(msg, 'GitHub lookup failed (rate limit or unknown user): ' + (err.message || err), 'err');
            } finally { busy(btn, false); }
        }
        btn.addEventListener('click', run);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    })();

    // ── Dork builder ────────────────────────────────────────
    (function initDorks() {
        const input = $('dorkInput'), type = $('dorkType'), btn = $('dorkBtn'), out = $('dorkOut'), links = $('dorkLinks');
        if (!btn) return;
        const TEMPLATES = {
            login: d => `site:${d} (inurl:login OR inurl:admin OR inurl:signin OR intitle:"login")`,
            files: d => `site:${d} (filetype:pdf OR filetype:doc OR filetype:docx OR filetype:xlsx OR filetype:csv)`,
            config: d => `site:${d} (inurl:.env OR inurl:config OR inurl:backup OR ext:env OR ext:ini OR ext:sql)`,
            dirs: d => `site:${d} intitle:"index of"`,
            errors: d => `site:${d} ("sql syntax" OR "stack trace" OR "fatal error" OR "debug mode")`,
            subs: d => `site:*.${d} -site:www.${d}`,
            cameras: d => `site:${d} (inurl:view.shtml OR inurl:control/userimage.html OR intitle:"webcamxp")`,
            emails: d => `site:${d} ("@${d}" OR inurl:contact OR inurl:team)`
        };
        function build() {
            const d = hostOnly(input.value);
            if (!d) { out.value = ''; links.innerHTML = ''; return; }
            const q = TEMPLATES[type.value](d);
            out.value = q;
            const e = encodeURIComponent(q);
            links.innerHTML = [
                linkPill('Google', 'https://www.google.com/search?q=' + e, 'fab fa-google'),
                linkPill('Bing', 'https://www.bing.com/search?q=' + e, 'fab fa-microsoft'),
                linkPill('DuckDuckGo', 'https://duckduckgo.com/?q=' + e, 'fas fa-globe'),
                linkPill('Copy', '#', 'fas fa-copy').replace('href="#"', `href="#" data-dork-copy="1"`)
            ].join('');
            const cp = links.querySelector('[data-dork-copy]');
            if (cp) cp.addEventListener('click', ev => { ev.preventDefault(); copyText(q); });
        }
        btn.addEventListener('click', build);
        type.addEventListener('change', build);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') build(); });
    })();

    // ── Cipher lab ──────────────────────────────────────────
    (function initCiphers() {
        const mode = $('cipherMode'), key = $('cipherKey'), input = $('cipherInput'), out = $('cipherOut'), msg = $('cipherMsg');
        const runBtn = $('cipherRun'), swap = $('cipherSwap'), copyBtn = $('cipherCopy');
        if (!runBtn) return;

        const MORSE = {
            A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
            I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
            Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
            Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
            5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--',
            '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-',
            '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-',
            '_': '..--.-', '"': '.-..-.', '$': '...-..-', '@': '.--.-.'
        };
        const MORSE_REV = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));

        function caesar(text, shift) {
            return text.replace(/[a-z]/gi, c => {
                const base = c <= 'Z' ? 65 : 97;
                return String.fromCharCode((c.charCodeAt(0) - base + shift + 26 * 10) % 26 + base);
            });
        }
        function atbash(text) {
            return text.replace(/[a-z]/gi, c => {
                const base = c <= 'Z' ? 65 : 97;
                return String.fromCharCode(base + 25 - (c.charCodeAt(0) - base));
            });
        }
        function vigenere(text, kw, decode) {
            const k = kw.replace(/[^a-z]/gi, '').toUpperCase();
            if (!k) throw new Error('Vigenère needs a key of letters.');
            let j = 0;
            return text.replace(/[a-z]/gi, c => {
                const base = c <= 'Z' ? 65 : 97;
                const shift = k.charCodeAt(j++ % k.length) - 65;
                return String.fromCharCode((c.charCodeAt(0) - base + (decode ? -shift : shift) + 260) % 26 + base);
            });
        }
        function xor(text, hexKey, decode) {
            const clean = hexKey.replace(/[^0-9a-f]/gi, '');
            if (!clean || clean.length % 2) throw new Error('XOR key must be an even-length hex string, e.g. 1a2b.');
            const kb = clean.match(/.{2}/g).map(h => parseInt(h, 16));
            if (decode) {
                const bytes = text.replace(/[^0-9a-f]/gi, '').match(/.{2}/g) || [];
                return bytes.map((h, i) => String.fromCharCode(parseInt(h, 16) ^ kb[i % kb.length])).join('');
            }
            const bytes = new TextEncoder().encode(text);
            return [...bytes].map((b, i) => (b ^ kb[i % kb.length]).toString(16).padStart(2, '0')).join('');
        }
        function morse(text, decode) {
            if (decode) {
                return text.trim().split(/\s+/).map(code => code === '/' ? ' ' : (MORSE_REV[code] || '?')).join('');
            }
            return [...text.toUpperCase()].map(c => c === ' ' ? '/' : (MORSE[c] || '?')).join(' ');
        }
        function binary(text, decode) {
            if (decode) {
                return (text.trim().match(/[01]{8}/g) || []).map(b => String.fromCharCode(parseInt(b, 2))).join('');
            }
            return [...new TextEncoder().encode(text)].map(b => b.toString(2).padStart(8, '0')).join(' ');
        }
        function hex(text, decode) {
            if (decode) {
                const clean = text.replace(/[^0-9a-f]/gi, '');
                const bytes = clean.match(/.{2}/g) || [];
                return new TextDecoder().decode(new Uint8Array(bytes.map(h => parseInt(h, 16))));
            }
            return [...new TextEncoder().encode(text)].map(b => b.toString(16).padStart(2, '0')).join('');
        }

        function run() {
            const text = input.value;
            if (!text) return setMsg(msg, 'Enter some input text.', 'err');
            const k = key.value.trim();
            try {
                let result = '';
                switch (mode.value) {
                    case 'caesar-enc': result = caesar(text, parseInt(k, 10) || 3); break;
                    case 'caesar-dec': result = caesar(text, -(parseInt(k, 10) || 3)); break;
                    case 'rot13': result = caesar(text, 13); break;
                    case 'atbash': result = atbash(text); break;
                    case 'vigenere-enc': result = vigenere(text, k, false); break;
                    case 'vigenere-dec': result = vigenere(text, k, true); break;
                    case 'xor': result = xor(text, k, false); break;
                    case 'xor-dec': result = xor(text, k, true); break;
                    case 'morse-enc': result = morse(text, false); break;
                    case 'morse-dec': result = morse(text, true); break;
                    case 'binary-enc': result = binary(text, false); break;
                    case 'binary-dec': result = binary(text, true); break;
                    case 'hex-enc': result = hex(text, false); break;
                    case 'hex-dec': result = hex(text, true); break;
                }
                out.value = result;
                setMsg(msg, 'Done. Classical ciphers are puzzles, not encryption.', 'ok');
            } catch (err) {
                setMsg(msg, err.message || String(err), 'err');
            }
        }
        runBtn.addEventListener('click', run);
        swap.addEventListener('click', () => { input.value = out.value; out.value = ''; });
        copyBtn.addEventListener('click', () => copyText(out.value));
    })();

    // ── Hash identifier ─────────────────────────────────────
    (function initHashId() {
        const input = $('hidInput'), btn = $('hidBtn'), out = $('hidOut'), links = $('hidLinks');
        if (!btn) return;
        function identify() {
            const h = input.value.trim();
            if (!h) return;
            const candidates = [];
            if (/^\$2[aby]?\$\d{2}\$/.test(h)) candidates.push(['bcrypt', 'Cost factor ' + h.split('$')[2]]);
            if (/^\$argon2(id|i|d)\$/.test(h)) candidates.push(['Argon2', 'Memory-hard password hash']);
            if (/^\$6\$/.test(h)) candidates.push(['SHA-512 crypt (Unix)', 'Prefix $6$']);
            if (/^\$5\$/.test(h)) candidates.push(['SHA-256 crypt (Unix)', 'Prefix $5$']);
            if (/^\$1\$/.test(h)) candidates.push(['MD5 crypt (Unix)', 'Prefix $1$']);
            if (/^[a-f0-9]{32}$/i.test(h)) candidates.push(['MD5', '32 hex chars'], ['NTLM', 'Same length — verify context'], ['MD4', '32 hex chars']);
            if (/^[a-f0-9]{40}$/i.test(h)) candidates.push(['SHA-1', '40 hex chars'], ['MySQL5 / SHA1', '40 hex chars']);
            if (/^[a-f0-9]{56}$/i.test(h)) candidates.push(['SHA-224', '56 hex chars']);
            if (/^[a-f0-9]{64}$/i.test(h)) candidates.push(['SHA-256', '64 hex chars'], ['SHA3-256', '64 hex chars']);
            if (/^[a-f0-9]{96}$/i.test(h)) candidates.push(['SHA-384', '96 hex chars']);
            if (/^[a-f0-9]{128}$/i.test(h)) candidates.push(['SHA-512', '128 hex chars'], ['Whirlpool', '128 hex chars']);
            if (/^eyJ[\w-]*\./.test(h)) candidates.push(['JSON Web Token', 'Use the JWT Decoder tool']);
            if (!candidates.length) candidates.push(['Unknown', 'Length: ' + h.length + ', charset: ' + (/^[a-f0-9]+$/i.test(h) ? 'hex' : 'mixed')]);
            kv(out, candidates.map(c => [c[0], c[1], 1]));
            links.innerHTML = h.length <= 128
                ? linkPill('CrackStation', 'https://crackstation.net/', 'fa-database') +
                  linkPill('Hashes.com', 'https://hashes.com/en/decrypt/hash', 'fa-key') +
                  linkPill('Google', 'https://www.google.com/search?q=' + encodeURIComponent('"' + h + '"'), 'fa-magnifying-glass')
                : '';
        }
        btn.addEventListener('click', identify);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') identify(); });
    })();

    // ── Code playground ─────────────────────────────────────
    (function initCodeLab() {
        const langSel = $('codeLang'), editor = $('codeInput'), out = $('codeOutput'), status = $('codeStatus');
        const runBtn = $('codeRun'), clearBtn = $('codeClear'), copyBtn = $('codeCopy'), msg = $('codeMsg');
        if (!runBtn) return;

        const STARTERS = {
            javascript: "// JavaScript\nconst nums = [1, 2, 3, 4, 5];\nconst sum = nums.reduce((a, b) => a + b, 0);\nconsole.log('sum =', sum);",
            typescript: "const greet = (name: string): string => `Hello, ${name}!`;\nconsole.log(greet('Shadat'));",
            python: "nums = [1, 2, 3, 4, 5]\nprint('sum =', sum(nums))",
            java: "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"Hello, Shadat!\");\n  }\n}",
            c: "#include <stdio.h>\nint main(void) {\n  printf(\"Hello, Shadat!\\n\");\n  return 0;\n}",
            cpp: "#include <iostream>\nint main() {\n  std::cout << \"Hello, Shadat!\" << std::endl;\n  return 0;\n}",
            csharp: "using System;\nclass Program {\n  static void Main() {\n    Console.WriteLine(\"Hello, Shadat!\");\n  }\n}",
            go: "package main\nimport \"fmt\"\nfunc main() {\n  fmt.Println(\"Hello, Shadat!\")\n}",
            rust: "fn main() {\n  println!(\"Hello, Shadat!\");\n}",
            php: "<?php\necho \"Hello, Shadat!\\n\";",
            ruby: "puts \"Hello, Shadat!\"",
            swift: "print(\"Hello, Shadat!\")",
            groovy: "println 'Hello, Shadat!'",
            bash: "#!/usr/bin/env bash\necho \"Hello, Shadat!\"",
            lua: "print(\"Hello, Shadat!\")",
            perl: "print \"Hello, Shadat!\\n\";",
            r: "print(\"Hello, Shadat!\")",
            haskell: "main :: IO ()\nmain = putStrLn \"Hello, Shadat!\"",
            elixir: "IO.puts(\"Hello, Shadat!\")",
            scala: "object Main extends App {\n  println(\"Hello, Shadat!\")\n}",
            nim: "echo \"Hello, Shadat!\"",
            pascal: "program Hello;\nbegin\n  writeln('Hello, Shadat!');\nend."
        };
        let lastStarter = '';
        function loadStarter() {
            const starter = STARTERS[langSel.value] || '';
            if (!editor.value.trim() || editor.value === lastStarter) {
                editor.value = starter;
                lastStarter = starter;
            }
        }
        langSel.addEventListener('change', loadStarter);
        loadStarter();

        async function run() {
            const code = editor.value;
            if (!code.trim()) return setMsg(msg, 'Write some code first.', 'err');
            busy(runBtn, true);
            status.textContent = 'running…';
            out.textContent = 'Compiling and running in the sandbox…';
            setMsg(msg, 'Sandbox: Wandbox (Piston fallback). Code is sent to a third-party service — never paste secrets.');
            try {
                const data = await pistonRun(langSel.value, code);
                out.textContent = pistonText(data);
                const exit = data.backend === 'wandbox'
                    ? data.data.status
                    : (data.data && data.data.run ? data.data.run.code : '?');
                status.textContent = 'exit ' + exit;
                setMsg(msg, 'Finished.', 'ok');
            } catch (err) {
                out.textContent = 'Error: ' + (err.message || err);
                status.textContent = 'error';
                setMsg(msg, 'Run failed: ' + (err.message || err), 'err');
            } finally { busy(runBtn, false); }
        }
        runBtn.addEventListener('click', run);
        clearBtn.addEventListener('click', () => { editor.value = ''; out.textContent = '// Output cleared.'; status.textContent = 'idle'; });
        copyBtn.addEventListener('click', () => copyText(out.textContent));
        editor.addEventListener('keydown', e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
            if (e.key === 'Tab') {
                e.preventDefault();
                const s = editor.selectionStart, en = editor.selectionEnd;
                editor.value = editor.value.slice(0, s) + '  ' + editor.value.slice(en);
                editor.selectionStart = editor.selectionEnd = s + 2;
            }
        });
    })();

    // ── Code fault finder ───────────────────────────────────
    (function initCodeReview() {
        const langSel = $('reviewLang'), input = $('reviewInput'), out = $('reviewOut');
        const btn = $('reviewBtn'), runBtn = $('reviewRun'), msg = $('reviewMsg');
        if (!btn) return;

        function analyze(code, lang) {
            const findings = [];
            const push = (sev, line, text, fix) => findings.push({ sev, line, text, fix });
            const lines = code.split('\n');

            // Bracket balance (string/comment naive strip)
            const stripped = code
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
                .replace(/(^|\s)#[^\n]*/g, '$1')
                .replace(/"(?:\\.|[^"\\])*"/g, '""')
                .replace(/'(?:\\.|[^'\\])*'/g, "''");
            const pairs = { ')': '(', ']': '[', '}': '{' };
            const stack = [];
            let brokenAt = 0;
            [...stripped].forEach((ch, i) => {
                if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
                else if (pairs[ch]) {
                    if (stack.pop() !== pairs[ch] && !brokenAt) brokenAt = stripped.slice(0, i).split('\n').length;
                }
            });
            if (stack.length || brokenAt) push('high', brokenAt || lines.length, 'Unbalanced brackets detected.', 'Check matching (), [] and {} near the reported line.');

            const jsish = lang === 'javascript' || lang === 'typescript';
            lines.forEach((line, i) => {
                const n = i + 1;
                if (jsish) {
                    if (/\bvar\s+/.test(line)) push('info', n, '`var` used — prefer `let`/`const` for block scope.', 'Replace with const/let.');
                    if (/[^=!<>]==[^=]/.test(line) || /!=[^=]/.test(line)) push('warn', n, 'Loose equality can coerce types unexpectedly.', 'Use === / !==.');
                    if (/\beval\s*\(/.test(line)) push('high', n, '`eval` executes arbitrary code.', 'Use JSON.parse or a parser.');
                    if (/\.innerHTML\s*=/.test(line)) push('high', n, 'Assigning user data to innerHTML risks XSS.', 'Use textContent or sanitize.');
                    if (/document\.write\s*\(/.test(line)) push('warn', n, 'document.write overwrites the document.', 'Use DOM APIs.');
                    if (/\bdebugger\b/.test(line)) push('warn', n, 'Leftover `debugger` statement.', 'Remove before shipping.');
                    if (/console\.(log|debug)\s*\(/.test(line)) push('info', n, 'Debug logging left in code.', 'Strip in production.');
                    if (/setTimeout\s*\(\s*['"]/.test(line)) push('warn', n, 'String passed to setTimeout is evaluated like eval.', 'Pass a function.');
                    if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(line)) push('warn', n, 'Empty catch block hides failures.', 'Log or handle the error.');
                }
                if (lang === 'python') {
                    if (/^\s*except\s*:/.test(line)) push('high', n, 'Bare except catches everything, including SystemExit.', 'Catch specific exceptions.');
                    if (/\beval\s*\(|\bexec\s*\(/.test(line)) push('high', n, 'Dynamic execution of strings.', 'Avoid eval/exec on untrusted input.');
                    if (/==\s*None/.test(line)) push('info', n, 'Compare to None with `is None`.', 'Use `is None`.');
                    if (/^\s*print\s+[^(]/.test(line)) push('warn', n, 'Python 2 print syntax.', 'Use print(...).');
                    if (/def\s+\w+\s*\([^)]*=\s*(\[\]|\{\})/.test(line)) push('warn', n, 'Mutable default argument is shared between calls.', 'Default to None and create inside.');
                }
                if (lang === 'c' || lang === 'cpp') {
                    if (/\bgets\s*\(/.test(line)) push('high', n, 'gets() cannot bound input.', 'Use fgets().');
                    if (/\bstrcpy\s*\(/.test(line)) push('warn', n, 'strcpy has no bounds checking.', 'Use strlcpy/snprintf.');
                    if (/\bsprintf\s*\(/.test(line)) push('warn', n, 'sprintf can overflow the buffer.', 'Use snprintf.');
                    if (/\bsystem\s*\(/.test(line)) push('high', n, 'system() is command-injection prone.', 'Avoid or validate strictly.');
                }
                if (lang === 'php') {
                    if (/\$_GET|\$_POST|\$_REQUEST/.test(line) && /(echo|print|query|include)/i.test(line)) push('high', n, 'Unsanitised request data reaches output/query.', 'Validate and escape.');
                    if (/\beval\s*\(/.test(line)) push('high', n, 'eval() on dynamic input.', 'Avoid.');
                }
                if (lang === 'bash') {
                    if (/curl[^\n|]*\|\s*(ba)?sh/.test(line)) push('high', n, 'Piping a download straight into a shell.', 'Download, inspect, then run.');
                    if (/\beval\s+/.test(line)) push('warn', n, 'eval in shell re-parses input.', 'Avoid.');
                }
                if (/\b(TODO|FIXME|HACK)\b/.test(line)) push('info', n, 'Unfinished marker: ' + line.trim().slice(0, 60), 'Resolve or track it.');
                if (/password\s*[:=]\s*['"][^'"]{3,}/i.test(line) || /api[_-]?key\s*[:=]\s*['"][^'"]{3,}/i.test(line)) {
                    push('high', n, 'Hardcoded credential-like literal.', 'Move to environment variables/secrets.');
                }
                if (line.length > 160) push('info', n, 'Very long line (' + line.length + ' chars).', 'Wrap for readability.');
                if (/[ \t]+$/.test(line)) push('info', n, 'Trailing whitespace.', 'Trim.');
            });

            const order = { high: 0, warn: 1, info: 2 };
            return findings.sort((a, b) => order[a.sev] - order[b.sev] || a.line - b.line);
        }

        function render(findings) {
            if (!findings.length) {
                out.innerHTML = `<div class="review-item ok"><i class="fas fa-circle-check"></i><div><b>No obvious issues found</b><p>Static checks only — review logic, tests and runtime behaviour manually.</p></div></div>`;
                return;
            }
            out.innerHTML = findings.map(f => `
                <div class="review-item ${f.sev}">
                    <span class="review-sev">${f.sev}</span>
                    <div><b>Line ${f.line}</b><p>${esc(f.text)}</p>${f.fix ? `<small>${esc(f.fix)}</small>` : ''}</div>
                </div>`).join('');
        }

        function runAnalyze() {
            const code = input.value;
            if (!code.trim()) return setMsg(msg, 'Paste code to analyze.', 'err');
            const findings = analyze(code, langSel.value);
            render(findings);
            const high = findings.filter(f => f.sev === 'high').length;
            setMsg(msg, `${findings.length} finding(s) · ${high} high severity. Static heuristics — false positives are possible.`, high ? 'warn' : 'ok');
        }

        async function runRemote() {
            const code = input.value;
            if (!code.trim()) return setMsg(msg, 'Paste code to run.', 'err');
            busy(runBtn, true);
            setMsg(msg, 'Compiling in sandbox…');
            try {
                const data = await pistonRun(langSel.value, code);
                const text = pistonText(data);
                out.insertAdjacentHTML('afterbegin', `<div class="review-item info"><span class="review-sev">run</span><div><b>Sandbox output</b><pre class="code-out" style="margin:.5rem 0 0;">${esc(text)}</pre></div></div>`);
                setMsg(msg, 'Sandbox run complete.', 'ok');
            } catch (err) {
                setMsg(msg, 'Sandbox run failed: ' + (err.message || err), 'err');
            } finally { busy(runBtn, false); }
        }

        btn.addEventListener('click', runAnalyze);
        runBtn.addEventListener('click', runRemote);
    })();

    console.log('[OK] tools.js loaded');
})();
