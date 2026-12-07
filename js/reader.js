/* ============================================================
   READING MODE — deep-linkable detail views
   ?project=<id>  ?cert=<id>  ?post=<id>  ?skill=<id>  ?note=<id>
   ============================================================ */
(function () {
    'use strict';

    const TYPES = {
        project: { key: 'sh_projects',       label: 'Case study',     section: 'projects' },
        cert:    { key: 'sh_certifications', label: 'Certification',  section: 'certifications' },
        post:    { key: 'sh_posts',          label: 'Article',        section: 'learning' },
        skill:   { key: 'sh_skills',         label: 'Competency',     section: 'technical' },
        note:    { key: 'sh_notes',          label: 'Note',           section: 'notes' }
    };

    const overlay   = () => document.getElementById('readerOverlay');
    const articleEl = () => document.getElementById('readerArticle');
    const scrollEl  = () => document.getElementById('readerScroll');
    const contextEl = () => document.getElementById('readerContext');
    const shareEl   = () => document.getElementById('readerShare');
    const extEl     = () => document.getElementById('readerExternal');

    let current = null;
    let lastFocus = null;
    let pushed = false;

    const esc = s => (window.Utils && Utils.esc)
        ? Utils.esc(String(s == null ? '' : s))
        : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const plain = s => String(s || '').replace(/[#*_`>\-]/g, ' ').replace(/\s+/g, ' ').trim();

    function collection(type) {
        const meta = TYPES[type];
        if (!meta || !window.Utils) return [];
        const items = Utils.getStorage(meta.key, []);
        return Array.isArray(items) ? items : [];
    }

    function resolve(type, value) {
        if (value && typeof value === 'object') return value;
        const id = String(value);
        return collection(type).find(x => String(x.id) === id) || null;
    }

    function readerUrl(type, id) {
        const url = new URL(window.location.href);
        url.search = '';
        url.hash = '';
        url.searchParams.set(type, id);
        return url.toString();
    }

    function currentTypeFromUrl() {
        const params = new URLSearchParams(window.location.search);
        for (const type of Object.keys(TYPES)) {
            if (params.has(type)) return { type, id: params.get(type) };
        }
        return null;
    }

    function formatBody(type, item) {
        if (type === 'post') {
            if (typeof window.formatBlogContent === 'function') return window.formatBlogContent(item.content || '');
            if (typeof formatDescription === 'function') return formatDescription(item.content || '');
        }
        if (type === 'note') {
            const html = item.content || '';
            return /<\/?[a-z][\s\S]*>/i.test(html) ? html : `<p>${esc(html).replace(/\n/g, '<br>')}</p>`;
        }
        const text = item.description || item.desc || item.summary || '';
        if (typeof formatDescription === 'function') return formatDescription(text);
        return `<p>${esc(text).replace(/\n/g, '<br>')}</p>`;
    }

    function tagsOf(item) {
        const raw = item.tags || '';
        if (Array.isArray(raw)) return raw;
        return raw.split(/[|,]/).map(t => t.trim()).filter(Boolean);
    }

    function readMinutes(text) {
        const words = plain(text).split(/\s+/).filter(Boolean).length;
        return Math.max(1, Math.round(words / 200));
    }

    function render(type, item) {
        const meta = TYPES[type];
        const body = articleEl();
        if (!body) return;

        const tags = tagsOf(item);
        const title = item.title || 'Untitled';
        const lede = item.summary || item.lede || '';
        const date = item.createdAt || item.date || '';
        const kicker = meta.label + (tags[0] ? ' · ' + tags[0] : '');
        const external = item.link && item.link !== '#' ? item.link : (item.pdf || '');

        const metaBits = [];
        if (date) {
            const pretty = window.Utils && Utils.formatDate ? Utils.formatDate(date) : date;
            metaBits.push(`<span><i class="fas fa-calendar"></i> ${esc(pretty)}</span>`);
        }
        if (type === 'post') metaBits.push(`<span><i class="fas fa-clock"></i> ${readMinutes(item.content)} min read</span>`);
        if (type === 'cert' && item.status) {
            metaBits.push(`<span class="reader-chip">${esc(item.status === 'active' ? 'Active certification' : 'Training completed')}</span>`);
        }
        if (type === 'skill' && item.icon) metaBits.push(`<span class="reader-chip">${esc(item.icon)}</span>`);

        body.innerHTML = `
            <div class="reader-hero">
                <span class="reader-kicker">${esc(kicker)}</span>
                <h1 class="reader-title">${esc(title)}</h1>
                ${lede && type !== 'post' ? `<p class="reader-lede">${esc(Utils.truncate ? Utils.truncate(plain(lede), 220) : plain(lede).slice(0, 220))}</p>` : ''}
                ${metaBits.length ? `<div class="reader-meta">${metaBits.join('')}</div>` : ''}
            </div>
            ${item.image ? `<figure class="reader-figure"><img src="${esc(item.image)}" alt="${esc(title)}" loading="lazy"></figure>` : ''}
            <div class="reader-body">${formatBody(type, item)}</div>
            ${tags.length ? `<div class="reader-tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
            <div class="reader-end">
                ${external ? `<a class="btn btn-primary" href="${esc(external)}" target="_blank" rel="noopener">
                    <i class="fas fa-external-link-alt"></i> ${type === 'cert' ? 'Verify certificate' : type === 'post' ? 'Open attachment' : 'Open project'}</a>` : ''}
                <button type="button" class="btn btn-outline" id="readerInlineShare">
                    <i class="fas fa-arrow-up-from-bracket"></i> Share this ${esc(meta.label.toLowerCase())}
                </button>
                <a class="btn btn-ghost" href="#${meta.section}" data-reader-close>Back to ${esc(meta.section)}</a>
            </div>`;

        const ctx = contextEl();
        if (ctx) ctx.textContent = `${meta.label} · ${title}`;

        const ext = extEl();
        if (ext) {
            if (external) { ext.href = external; ext.hidden = false; }
            else { ext.hidden = true; ext.removeAttribute('href'); }
        }

        const inline = document.getElementById('readerInlineShare');
        if (inline) inline.addEventListener('click', () => share());
    }

    function share() {
        if (!current) return;
        const url = readerUrl(current.type, current.item.id);
        const title = current.item.title || document.title;
        if (navigator.share) {
            navigator.share({ title, url }).catch(err => {
                if (err && err.name === 'AbortError') return;
                copy(url);
            });
        } else {
            copy(url);
        }
    }

    function copy(text) {
        return navigator.clipboard.writeText(text)
            .then(() => window.Utils && Utils.showToast('Link copied to clipboard', 'success'))
            .catch(() => window.Utils && Utils.showToast('Could not copy the link', 'error'));
    }

    function open(type, value, opts) {
        const item = resolve(type, value);
        if (!item || !overlay()) return false;
        current = { type, item };
        render(type, item);

        const ov = overlay();
        lastFocus = document.activeElement;
        ov.classList.add('open');
        ov.setAttribute('aria-hidden', 'false');
        document.documentElement.classList.add('reader-open');

        const scroller = scrollEl();
        if (scroller) scroller.scrollTop = 0;

        if (!opts || !opts.fromHistory) {
            const url = readerUrl(type, item.id);
            history.pushState({ shReader: true, type, id: item.id }, '', url);
            pushed = true;
        }

        const closeBtn = ov.querySelector('.reader-close');
        if (closeBtn) setTimeout(() => closeBtn.focus({ preventScroll: true }), 60);
        return true;
    }

    function close(fromPop) {
        const ov = overlay();
        if (!ov || !ov.classList.contains('open')) return;
        ov.classList.remove('open');
        ov.setAttribute('aria-hidden', 'true');
        document.documentElement.classList.remove('reader-open');
        current = null;

        if (!fromPop && pushed && history.state && history.state.shReader) {
            pushed = false;
            history.back();
            return;
        }
        pushed = false;
        if (!fromPop) {
            const url = new URL(window.location.href);
            Object.keys(TYPES).forEach(t => url.searchParams.delete(t));
            history.replaceState(null, '', url);
        }
        if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }

    function openFromUrl() {
        const found = currentTypeFromUrl();
        if (!found) return;
        const item = resolve(found.type, found.id);
        if (!item) return;
        open(found.type, item, { fromHistory: true });
    }

    // ── Events ──────────────────────────────────────────────
    document.addEventListener('click', (e) => {
        const shareBtn = e.target.closest('[data-reader-share]');
        if (shareBtn) {
            e.preventDefault();
            e.stopPropagation();
            const type = shareBtn.dataset.readerShare;
            const item = resolve(type, shareBtn.dataset.id);
            if (!item) return;
            const url = readerUrl(type, item.id);
            if (navigator.share) {
                navigator.share({ title: item.title || document.title, url })
                    .catch(err => { if (!err || err.name !== 'AbortError') copy(url); });
            } else {
                copy(url);
            }
            return;
        }

        const trigger = e.target.closest('[data-reader]');
        if (trigger && !e.target.closest('[data-reader-share]')) {
            const type = trigger.dataset.reader;
            const item = resolve(type, trigger.dataset.id);
            if (!item) return;
            e.preventDefault();
            open(type, item);
        }
    });

    document.addEventListener('keydown', (e) => {
        if (!current) return;
        if (e.key === 'Escape') { e.preventDefault(); close(); }
    });

    window.addEventListener('popstate', () => {
        if (currentTypeFromUrl()) openFromUrl();
        else close(true);
    });

    document.addEventListener('DOMContentLoaded', () => {
        const ov = overlay();
        if (!ov) return;

        ov.querySelectorAll('[data-reader-close]').forEach(btn => {
            btn.addEventListener('click', (e) => { e.preventDefault(); close(); });
        });
        const shareBtn = shareEl();
        if (shareBtn) shareBtn.addEventListener('click', share);

        const scroller = scrollEl();
        if (scroller) {
            scroller.addEventListener('scroll', () => {
                const max = scroller.scrollHeight - scroller.clientHeight;
                const pct = max > 0 ? (scroller.scrollTop / max) * 100 : 0;
                document.documentElement.style.setProperty('--reader-progress', pct.toFixed(2) + '%');
            }, { passive: true });
        }

        setTimeout(openFromUrl, 50);
        window.addEventListener('sh:content-loaded', () => {
            if (!current && currentTypeFromUrl()) openFromUrl();
        });
    });

    window.SHReader = { open, close, current: () => current };

    console.log('[OK] reader.js loaded');
})();
