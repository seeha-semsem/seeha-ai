(function () {
    'use strict';

    /* ------------------------------------------------------------------ */
    /* providers                                                          */
    /* ------------------------------------------------------------------ */
    var PROVIDERS = {
        pollinations: {
            label: 'Pollinations',
            arabic: 'بوليناشنز',
            base: 'https://text.pollinations.ai/openai',
            keyless: true,
            signup: 'https://pollinations.ai',
            limits: 'من غير حساب ولا مفتاح. طلب واحد كل 15 ثانية، وأقصى طول للطلب 16,000 حرف.',
            defaultModel: 'openai-fast',
            models: ['openai-fast'],
            vision: false
        },
        groq: {
            label: 'Groq',
            arabic: 'جروك',
            base: 'https://api.groq.com/openai/v1',
            keyless: false,
            signup: 'https://console.groq.com/keys',
            limits: 'مفتاح مجاني بدون بطاقة: 30 طلب في الدقيقة، وألف طلب في اليوم، و8 آلاف توكن في الدقيقة.',
            defaultModel: 'openai/gpt-oss-120b',
            models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
            vision: false
        },
        gemini: {
            label: 'Google Gemini',
            arabic: 'جيميني',
            base: 'https://generativelanguage.googleapis.com/v1beta',
            keyless: false,
            signup: 'https://aistudio.google.com/apikey',
            limits: 'مفتاح مجاني بدون بطاقة. موديل Lite: 15 طلب في الدقيقة و500 في اليوم. موديل Flash: 5 في الدقيقة و20 في اليوم.',
            defaultModel: 'gemini-3.5-flash-lite',
            models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'],
            vision: true
        },
        openrouter: {
            label: 'OpenRouter',
            arabic: 'أوبن راوتر',
            base: 'https://openrouter.ai/api/v1',
            keyless: false,
            signup: 'https://openrouter.ai/keys',
            limits: 'موديلات :free بس. 20 طلب في الدقيقة و50 طلب في اليوم.',
            defaultModel: 'openrouter/free',
            models: ['openrouter/free'],
            vision: false
        }
    };
    var ORDER = ['pollinations', 'groq', 'gemini', 'openrouter'];

    /* ------------------------------------------------------------------ */
    /* storage                                                            */
    /* ------------------------------------------------------------------ */
    var K = {
        settings: 'seeha.ai.settings.v1',
        keys: 'seeha.ai.keys.v1',
        convs: 'seeha.ai.convs.v1',
        tasks: 'seeha.ai.tasks.v1'
    };

    function load(key, fallback) {
        try {
            var raw = window.localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function store(key, value) {
        try {
            window.localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            return false;
        }
    }

    var settings = Object.assign(
        { order: ORDER.slice(), models: {}, web: true, speak: false, persona: '', saveKeys: false },
        load(K.settings, {}) || {}
    );
    var keys = load(K.keys, {}) || {};
    var convs = load(K.convs, []) || [];
    var tasks = load(K.tasks, []) || [];
    var activeId = convs.length ? convs[0].id : null;
    var busy = false;
    var abortRef = null;
    var attachments = [];
    var streamEl = null;

    function uid(prefix) {
        return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1000);
    }

    function persistConvs() {
        while (convs.length > 40) convs.pop();
        convs.forEach(function (conv) {
            if (conv.messages.length > 120) conv.messages = conv.messages.slice(-120);
        });
        if (!store(K.convs, convs)) {
            while (convs.length > 1 && !store(K.convs, convs)) convs.pop();
        }
    }

    function persistSettings() {
        store(K.settings, settings);
    }

    function persistKeys() {
        if (settings.saveKeys) store(K.keys, keys);
        else store(K.keys, {});
    }

    function activeConv() {
        for (var i = 0; i < convs.length; i += 1) if (convs[i].id === activeId) return convs[i];
        return null;
    }

    function newConversation() {
        var conv = { id: uid('c'), title: 'محادثة جديدة', updated: Date.now(), messages: [] };
        convs.unshift(conv);
        activeId = conv.id;
        persistConvs();
        renderConvList();
        renderMessages();
        $('input').focus();
    }

    /* ------------------------------------------------------------------ */
    /* helpers                                                            */
    /* ------------------------------------------------------------------ */
    function $(id) {
        return document.getElementById(id);
    }

    function systemPrompt() {
        var base = [
            'إنت "مساعد سيحا"، مساعد ذكي جوه تطبيق صغير على الموبايل.',
            'بتساعد في الكتابة والترجمة والتلخيص والبرمجة وتنظيم اليوم.',
            'اتكلم مصري بسيط وقريب، ولو المستخدم كتب بالإنجليزي رد بالإنجليزي.',
            'خليك مباشر ومختصر، واسأل سؤال واحد بس لو محتاج توضيح.',
            'لو عندك نتايج بحث مرفقة، اعتمد عليها واذكر الروابط في آخر الرد.',
            'لو مش متأكد من معلومة، قول إنك مش متأكد بدل ما تخترع.',
            'استخدم تنسيق بسيط: عناوين قصيرة ونقط، وكود بين ``` لو فيه كود.'
        ].join('\n');
        var extra = (settings.persona || '').trim();
        return extra ? base + '\n\nتعليمات من صاحب التطبيق:\n' + extra : base;
    }

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function providerName(id) {
        return PROVIDERS[id] ? PROVIDERS[id].arabic : id;
    }

    function availableChain() {
        return (settings.order || ORDER).filter(function (id) {
            return PROVIDERS[id] && (PROVIDERS[id].keyless || (keys[id] || '').trim());
        });
    }

    function friendlyError(status, detail) {
        if (status === 401 || status === 403) return 'المفتاح غلط أو مش مفعّل عند المزود ده.';
        if (status === 429) return 'الحد المجاني بتاع المزود ده خلص دلوقتي. استنى شوية أو بدّل المزود.';
        if (status === 404) return 'الموديل ده مش موجود عند المزود ده. جرّب تحمّل قايمة الموديلات.';
        if (status >= 500) return 'المزود عنده مشكلة دلوقتي. جرّب تاني بعد شوية.';
        return 'حصل خطأ رقم ' + status + (detail ? ' (' + String(detail).slice(0, 160) + ')' : '');
    }

    function budgetFor(id) {
        if (id === 'pollinations' || id === 'groq') return 12000;
        if (id === 'openrouter') return 24000;
        return 48000;
    }

    function trimMessages(messages, budget) {
        var system = messages.filter(function (m) { return m.role === 'system'; });
        var rest = messages.filter(function (m) { return m.role !== 'system'; });
        var kept = [];
        var used = system.reduce(function (n, m) { return n + m.content.length; }, 0);
        for (var i = rest.length - 1; i >= 0; i -= 1) {
            var size = rest[i].content.length + (rest[i].images ? 6000 : 0);
            if (used + size > budget && kept.length) break;
            kept.unshift(rest[i]);
            used += size;
        }
        return system.concat(kept);
    }

    /* ------------------------------------------------------------------ */
    /* chat request                                                       */
    /* ------------------------------------------------------------------ */
    function openAiBody(id, model, messages) {
        return {
            model: model,
            stream: true,
            messages: messages.map(function (m) {
                if (m.images && m.images.length && id !== 'pollinations') {
                    var parts = [{ type: 'text', text: m.content }];
                    m.images.forEach(function (url) { parts.push({ type: 'image_url', image_url: { url: url } }); });
                    return { role: m.role, content: parts };
                }
                return { role: m.role, content: m.content };
            })
        };
    }

    function geminiBody(messages) {
        var system = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; }).join('\n\n');
        var contents = messages.filter(function (m) { return m.role !== 'system'; }).map(function (m) {
            var parts = [];
            if (m.content) parts.push({ text: m.content });
            (m.images || []).forEach(function (dataUrl) {
                var comma = dataUrl.indexOf(',');
                var meta = dataUrl.slice(0, comma);
                var mime = meta.slice(meta.indexOf(':') + 1, meta.indexOf(';'));
                parts.push({ inlineData: { mimeType: mime || 'image/jpeg', data: dataUrl.slice(comma + 1) } });
            });
            return { role: m.role === 'assistant' ? 'model' : 'user', parts: parts };
        });
        var body = { contents: contents, generationConfig: { temperature: 0.8 } };
        if (system) body.systemInstruction = { parts: [{ text: system }] };
        return body;
    }

    async function chatStream(opts) {
        var info = PROVIDERS[opts.provider];
        var key = (opts.apiKey || '').trim();
        if (!info.keyless && !key) throw new Error('محتاج مفتاح ' + info.arabic + ' من الإعدادات.');
        var messages = trimMessages(opts.messages, budgetFor(opts.provider));
        var url, body, headers = { 'Content-Type': 'application/json' };

        if (opts.provider === 'gemini') {
            url = info.base + '/models/' + encodeURIComponent(opts.model) + ':streamGenerateContent?alt=sse&key=' + encodeURIComponent(key);
            body = geminiBody(messages);
        } else if (opts.provider === 'pollinations') {
            url = info.base;
            body = openAiBody('pollinations', opts.model || 'openai-fast', messages);
        } else {
            url = info.base + '/chat/completions';
            headers.Authorization = 'Bearer ' + key;
            body = openAiBody(opts.provider, opts.model, messages);
            if (opts.provider === 'openrouter') {
                headers['HTTP-Referer'] = 'https://seeha-semsem.github.io/';
                headers['X-Title'] = 'Seeha assistant';
            }
        }

        var timeoutSignal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(90000) : null;
        var signal = opts.signal || timeoutSignal || undefined;

        var res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: signal });
        if (!res.ok) {
            var detail = '';
            try {
                var text = await res.text();
                try {
                    var parsed = JSON.parse(text);
                    detail = (parsed && parsed.error && parsed.error.message) || text;
                } catch (e2) {
                    detail = text;
                }
            } catch (e3) { /* ignore */ }
            throw new Error(friendlyError(res.status, detail));
        }
        if (!res.body) throw new Error('المزود مبعتش رد.');

        var reader = res.body.getReader();
        var decoder = new TextDecoder();
        var buffer = '';
        var out = '';
        for (;;) {
            var chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            var lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (var i = 0; i < lines.length; i += 1) {
                var line = lines[i].trim();
                if (line.indexOf('data:') !== 0) continue;
                var payload = line.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                var piece = '';
                try {
                    var json = JSON.parse(payload);
                    if (json.choices && json.choices[0] && json.choices[0].delta) {
                        piece = json.choices[0].delta.content || '';
                    } else if (json.candidates && json.candidates[0] && json.candidates[0].content) {
                        piece = (json.candidates[0].content.parts || []).map(function (p) { return p.text || ''; }).join('');
                    }
                } catch (e4) {
                    piece = '';
                }
                if (piece) {
                    out += piece;
                    if (opts.onText) opts.onText(piece);
                }
            }
        }
        if (!out.trim()) throw new Error('الرد رجع فاضي. جرّب تاني أو بدّل الموديل.');
        return out;
    }

    async function listModels(id) {
        var key = (keys[id] || '').trim();
        if (id === 'pollinations') {
            var res = await fetch('https://text.pollinations.ai/models');
            var json = await res.json();
            var names = (Array.isArray(json) ? json : []).map(function (m) { return m && m.name; }).filter(Boolean);
            return names.length ? names : PROVIDERS.pollinations.models;
        }
        if (id === 'gemini') {
            if (!key) throw new Error('حط مفتاح جيميني الأول.');
            var r = await fetch(PROVIDERS.gemini.base + '/models?key=' + encodeURIComponent(key));
            var j = await r.json();
            if (!r.ok) throw new Error(friendlyError(r.status, j && j.error && j.error.message));
            return (j.models || [])
                .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
                .map(function (m) { return String(m.name || '').replace('models/', ''); })
                .filter(Boolean);
        }
        var headers = {};
        if (key) headers.Authorization = 'Bearer ' + key;
        var resp = await fetch(PROVIDERS[id].base + '/models', { headers: headers });
        var data = await resp.json();
        if (!resp.ok) throw new Error(friendlyError(resp.status, data && data.error && data.error.message));
        var arr = Array.isArray(data) ? data : data.data || [];
        var ids = arr.map(function (m) { return m && m.id; }).filter(Boolean);
        if (id === 'openrouter') ids = ids.filter(function (x) { return /:free$/.test(x); });
        return ids;
    }

    /* ------------------------------------------------------------------ */
    /* web search                                                         */
    /* ------------------------------------------------------------------ */
    var JINA = 'https://r.jina.ai/';

    function cleanText(text) {
        return String(text || '')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/[#*_>`]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function realUrl(raw) {
        var m = String(raw).match(/[?&]uddg=([^&]+)/);
        if (m) {
            try { return decodeURIComponent(m[1]); } catch (e) { return raw; }
        }
        return raw;
    }

    function parseDuck(markdown) {
        var hits = [];
        var blocks = String(markdown).split(/\n(?=#{2,3}\s*\[)/);
        for (var i = 0; i < blocks.length; i += 1) {
            var head = blocks[i].match(/^#{2,3}\s*\[([\s\S]*?)\]\((\S+?)\)/);
            if (!head) continue;
            var url = realUrl(head[2]);
            if (!/^https?:/i.test(url)) continue;
            if (/duckduckgo\.com/i.test(url)) continue;
            hits.push({
                title: cleanText(head[1]),
                url: url,
                snippet: cleanText(blocks[i].slice(head[0].length)).slice(0, 260)
            });
            if (hits.length >= 6) break;
        }
        return hits;
    }

    async function duckSearch(query) {
        var target = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query);
        var res = await fetch(JINA + target, { headers: { Accept: 'text/plain' } });
        if (!res.ok) throw new Error('jina ' + res.status);
        return parseDuck(await res.text());
    }

    async function wikiSearch(query, lang) {
        var api = 'https://' + lang + '.wikipedia.org/w/api.php?action=query&list=search&srsearch=' +
            encodeURIComponent(query) + '&format=json&origin=*&srlimit=4';
        var res = await fetch(api);
        if (!res.ok) return [];
        var json = await res.json();
        var items = (json.query && json.query.search) || [];
        var hits = [];
        for (var i = 0; i < Math.min(items.length, 3); i += 1) {
            var title = String(items[i].title || '');
            if (!title) continue;
            var snippet = cleanText(items[i].snippet);
            try {
                var s = await fetch('https://' + lang + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title));
                if (s.ok) {
                    var sj = await s.json();
                    if (sj.extract) snippet = String(sj.extract).slice(0, 400);
                }
            } catch (e) { /* keep snippet */ }
            hits.push({
                title: title,
                url: 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')),
                snippet: snippet
            });
        }
        return hits;
    }

    async function webSearch(query) {
        var notes = [];
        var hits = [];
        try {
            hits = await duckSearch(query);
        } catch (e) {
            notes.push('بحث داك داك مش شغال دلوقتي');
        }
        if (!hits.length) {
            try {
                hits = await wikiSearch(query, 'ar');
                if (!hits.length) hits = await wikiSearch(query, 'en');
                if (hits.length) notes.push('النتايج من ويكيبيديا');
            } catch (e2) {
                notes.push('ويكيبيديا مش شغالة دلوقتي');
            }
        }
        return { hits: hits, note: notes.join('، ') };
    }

    function buildContext(query, hits) {
        var lines = ['نتايج بحث حديثة عن: ' + query];
        hits.forEach(function (hit, i) {
            lines.push((i + 1) + '. ' + hit.title + ' — ' + hit.url);
            if (hit.snippet) lines.push('   ' + hit.snippet);
        });
        lines.push('\nاستخدم المعلومات دي في ردك، واذكر الروابط اللي استخدمتها في آخر الرد.');
        return lines.join('\n');
    }

    /* ------------------------------------------------------------------ */
    /* rendering                                                          */
    /* ------------------------------------------------------------------ */
    function renderConvList() {
        var box = $('convList');
        box.innerHTML = '';
        convs.forEach(function (conv) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'conv' + (conv.id === activeId ? ' is-active' : '');
            btn.textContent = conv.title || 'محادثة';
            btn.addEventListener('click', function () {
                activeId = conv.id;
                renderConvList();
                renderMessages();
            });
            box.appendChild(btn);
        });
    }

    function messageNode(msg) {
        var wrap = document.createElement('div');
        wrap.className = 'msg ' + (msg.role === 'user' ? 'user' : 'assistant') + (msg.error ? ' error' : '');
        var head = document.createElement('div');
        head.className = 'msg-head';
        var who = document.createElement('span');
        who.textContent = msg.role === 'user' ? 'إنت' : 'المساعد';
        head.appendChild(who);
        if (msg.provider) {
            var prov = document.createElement('span');
            prov.className = 'msg-provider';
            prov.textContent = providerName(msg.provider);
            head.appendChild(prov);
        }
        wrap.appendChild(head);

        var body = document.createElement('div');
        body.className = 'msg-body';
        body.setAttribute('dir', 'auto');
        renderRich(body, msg.content || '');
        wrap.appendChild(body);

        if (msg.sources && msg.sources.length) {
            var list = document.createElement('ul');
            list.className = 'sources';
            msg.sources.forEach(function (source) {
                var li = document.createElement('li');
                var a = document.createElement('a');
                a.href = source.url;
                a.target = '_blank';
                a.rel = 'noreferrer';
                a.textContent = source.title || source.url;
                li.appendChild(a);
                list.appendChild(li);
            });
            wrap.appendChild(list);
        }

        if (msg.role === 'assistant') {
            var tools = document.createElement('div');
            tools.className = 'msg-tools';
            var copy = document.createElement('button');
            copy.type = 'button';
            copy.className = 'linkish';
            copy.textContent = 'انسخ';
            copy.addEventListener('click', function () {
                copyText(msg.content || '');
                copy.textContent = 'اتنسخ';
                setTimeout(function () { copy.textContent = 'انسخ'; }, 1600);
            });
            tools.appendChild(copy);
            var say = document.createElement('button');
            say.type = 'button';
            say.className = 'linkish';
            say.textContent = 'اقرأه';
            say.addEventListener('click', function () { speak(msg.content || ''); });
            tools.appendChild(say);
            wrap.appendChild(tools);
        }
        return wrap;
    }

    function renderRich(container, text) {
        var parts = String(text).split('```');
        parts.forEach(function (part, index) {
            if (index % 2 === 1) {
                var pre = document.createElement('pre');
                pre.className = 'code';
                pre.setAttribute('dir', 'ltr');
                pre.textContent = part.replace(/^[a-zA-Z0-9+#-]*\n/, '');
                container.appendChild(pre);
            } else {
                var chunks = part.split(/\*\*(.+?)\*\*/g);
                chunks.forEach(function (chunk, i) {
                    if (i % 2 === 1) {
                        var strong = document.createElement('strong');
                        strong.textContent = chunk;
                        container.appendChild(strong);
                    } else if (chunk) {
                        container.appendChild(document.createTextNode(chunk));
                    }
                });
            }
        });
    }

    function renderMessages() {
        var conv = activeConv();
        var box = $('transcript');
        box.innerHTML = '';
        if (!conv || !conv.messages.length) {
            var empty = document.createElement('div');
            empty.className = 'empty';
            var p = document.createElement('p');
            p.textContent = 'اكتب أي حاجة، أو اختار من دول:';
            empty.appendChild(p);
            var suggest = document.createElement('div');
            suggest.className = 'suggest';
            [
                'اكتبلي كابشن قصير لفيديو مونتاج',
                'لخصلي الفرق بين i5 و i7 ببساطة',
                'خطط يومي: شغل مونتاج 4 ساعات ومكالمة',
                'اشرحلي يعني إيه async في جافاسكريبت'
            ].forEach(function (text) {
                var b = document.createElement('button');
                b.type = 'button';
                b.textContent = text;
                b.addEventListener('click', function () { send(text); });
                suggest.appendChild(b);
            });
            empty.appendChild(suggest);
            box.appendChild(empty);
        } else {
            conv.messages.forEach(function (msg) { box.appendChild(messageNode(msg)); });
        }
        box.scrollTop = box.scrollHeight;
    }

    function setStatus(text) {
        var el = $('status');
        if (!text) {
            el.hidden = true;
            el.textContent = '';
            return;
        }
        el.hidden = false;
        el.textContent = text;
    }

    function setNotes(list) {
        var el = $('notes');
        el.innerHTML = '';
        if (!list || !list.length) {
            el.hidden = true;
            return;
        }
        el.hidden = false;
        list.forEach(function (note) {
            var li = document.createElement('li');
            li.textContent = note;
            el.appendChild(li);
        });
    }

    function renderFiles() {
        var box = $('files');
        box.innerHTML = '';
        if (!attachments.length) {
            box.hidden = true;
            return;
        }
        box.hidden = false;
        attachments.forEach(function (item, index) {
            var span = document.createElement('span');
            span.className = 'file';
            span.textContent = (item.image ? 'صورة: ' : 'ملف: ') + item.name;
            var x = document.createElement('button');
            x.type = 'button';
            x.textContent = '×';
            x.setAttribute('aria-label', 'شيل ' + item.name);
            x.addEventListener('click', function () {
                attachments.splice(index, 1);
                renderFiles();
            });
            span.appendChild(x);
            box.appendChild(span);
        });
    }

    function updateProviderLine() {
        var chain = availableChain();
        var line = chain.length
            ? 'شغال على ' + providerName(chain[0]) + (chain.length > 1 ? ' وفي ' + (chain.length - 1) + ' بدائل لو وقف' : '')
            : 'محتاج مفتاح أو سيب بوليناشنز مفتوح';
        $('providerLine').textContent = line;
        $('composerHint').textContent = chain.length
            ? 'الردود بتيجي من ' + providerName(chain[0]) + '. غيّر المزود من الإعدادات.'
            : 'مفيش مزود جاهز. افتح الإعدادات.';
    }

    /* ------------------------------------------------------------------ */
    /* send                                                               */
    /* ------------------------------------------------------------------ */
    async function send(rawText) {
        var text = (rawText || $('input').value || '').trim();
        if (busy || !text) return;
        var chain = availableChain();
        if (!chain.length) {
            setNotes(['مفيش مزود جاهز. افتح الإعدادات وحط مفتاح، أو سيب بوليناشنز.']);
            return;
        }
        var conv = activeConv();
        if (!conv) {
            newConversation();
            conv = activeConv();
        }

        var fileText = attachments.filter(function (a) { return a.text; })
            .map(function (a) { return '\n\n[ملف: ' + a.name + ']\n' + a.text; }).join('');
        var images = attachments.filter(function (a) { return a.image; }).map(function (a) { return a.image; });
        var userMsg = { role: 'user', content: text + fileText, files: attachments.map(function (a) { return a.name; }) };
        conv.messages.push(userMsg);
        conv.updated = Date.now();
        if (conv.messages.length === 1) {
            conv.title = text.length > 30 ? text.slice(0, 30) + '…' : text;
        }
        persistConvs();
        renderConvList();
        renderMessages();

        $('input').value = '';
        attachments = [];
        renderFiles();
        busy = true;
        setNotes([]);
        setStatus('بفكر…');
        $('sendBtn').hidden = true;
        $('stopBtn').hidden = false;

        var context = '';
        var sources = [];
        var notes = [];

        if (settings.web) {
            setStatus('ببحث في الويب…');
            try {
                var result = await webSearch(text);
                if (result.hits.length) {
                    var top = result.hits.slice(0, 5);
                    sources = top.map(function (h) { return { title: h.title, url: h.url }; });
                    context = buildContext(text, top);
                } else {
                    notes.push('مفيش نتايج بحث، هرد من معرفتي.');
                }
                if (result.note) notes.push(result.note);
            } catch (e) {
                notes.push('البحث في الويب فشل، هرد من معرفتي.');
            }
        }

        var visionMissing = images.length > 0 && !PROVIDERS[chain[0]].vision;
        var imageNote = visionMissing
            ? '\n\n[ملحوظة: المستخدم أرفق صورة، لكن المزود الشغال دلوقتي مش بيقرا صور. قول له كده بصراحة واقترح يشغّل جيميني بمفتاح مجاني.]'
            : '';

        var outgoing = [{ role: 'system', content: systemPrompt() }];
        conv.messages.forEach(function (m, index) {
            var isLast = index === conv.messages.length - 1;
            var extra = isLast ? (context ? '\n\n' + context : '') + imageNote : '';
            outgoing.push({
                role: m.role,
                content: (m.content || '') + extra,
                images: isLast ? images : undefined
            });
        });

        // streaming placeholder
        var box = $('transcript');
        var placeholder = document.createElement('div');
        placeholder.className = 'msg assistant';
        var head = document.createElement('div');
        head.className = 'msg-head';
        var who = document.createElement('span');
        who.textContent = 'المساعد';
        head.appendChild(who);
        placeholder.appendChild(head);
        var body = document.createElement('div');
        body.className = 'msg-body';
        body.setAttribute('dir', 'auto');
        placeholder.appendChild(body);
        box.appendChild(placeholder);
        box.scrollTop = box.scrollHeight;

        var controller = new AbortController();
        abortRef = controller;
        var failures = [];

        for (var i = 0; i < chain.length; i += 1) {
            var pid = chain[i];
            var model = (settings.models && settings.models[pid]) || PROVIDERS[pid].defaultModel;
            try {
                setStatus('بكتب… (' + providerName(pid) + ')');
                body.textContent = '';
                var answer = await chatStream({
                    provider: pid,
                    model: model,
                    apiKey: keys[pid],
                    messages: outgoing,
                    signal: controller.signal,
                    onText: function (piece) {
                        body.textContent += piece;
                        box.scrollTop = box.scrollHeight;
                    }
                });
                conv.messages.push({ role: 'assistant', content: answer, sources: sources, provider: pid, model: model });
                conv.updated = Date.now();
                persistConvs();
                placeholder.remove();
                renderMessages();
                setStatus('رد من ' + providerName(pid));
                if (failures.length) {
                    notes = notes.concat(['المزود الأول مردش، فالمحادثة اتبعتت لـ ' + providerName(pid) + ' بدل منه.']);
                }
                setNotes(notes);
                if (settings.speak) speak(answer);
                busy = false;
                abortRef = null;
                $('sendBtn').hidden = false;
                $('stopBtn').hidden = true;
                return;
            } catch (error) {
                if (controller.signal.aborted) {
                    var partial = body.textContent.trim();
                    conv.messages.push({
                        role: 'assistant',
                        content: partial ? partial + '\n\n(وقفت الرد)' : '(وقفت الرد قبل ما يبدأ)'
                    });
                    persistConvs();
                    placeholder.remove();
                    renderMessages();
                    setStatus('وقفت الرد.');
                    busy = false;
                    abortRef = null;
                    $('sendBtn').hidden = false;
                    $('stopBtn').hidden = true;
                    return;
                }
                failures.push(providerName(pid) + ': ' + (error && error.message ? error.message : error));
                body.textContent = '';
            }
        }

        placeholder.remove();
        conv.messages.push({
            role: 'assistant',
            error: true,
            content: 'مش قادر أجيب رد من أي مزود. جرّب تاني أو بدّل الموديل من الإعدادات.\n\n' + failures.join('\n')
        });
        persistConvs();
        renderMessages();
        setStatus('');
        setNotes(notes.concat(failures));
        busy = false;
        abortRef = null;
        $('sendBtn').hidden = false;
        $('stopBtn').hidden = true;
    }

    /* ------------------------------------------------------------------ */
    /* files, voice, clipboard                                            */
    /* ------------------------------------------------------------------ */
    async function addFiles(list) {
        if (!list) return;
        for (var i = 0; i < list.length; i += 1) {
            var file = list[i];
            if (file.type && file.type.indexOf('image/') === 0) {
                if (file.size > 4 * 1024 * 1024) {
                    setNotes(['الصورة ' + file.name + ' أكبر من 4 ميجا.']);
                    continue;
                }
                var dataUrl = await new Promise(function (resolve) {
                    var reader = new FileReader();
                    reader.onload = function () { resolve(String(reader.result || '')); };
                    reader.readAsDataURL(file);
                });
                attachments.push({ name: file.name, image: dataUrl });
            } else if (/\.pdf$/i.test(file.name)) {
                setNotes(['ملفات PDF مش مدعومة. حوّله نص أو صور.']);
            } else if ((file.type && file.type.indexOf('text/') === 0) ||
                /\.(txt|md|csv|json|js|ts|tsx|html|css|py|java|c|cpp|xml|yml|yaml|log)$/i.test(file.name)) {
                var text = await file.text();
                attachments.push({ name: file.name, text: text.slice(0, 20000) });
            } else {
                setNotes(['نوع الملف ' + file.name + ' مش مدعوم.']);
            }
        }
        renderFiles();
    }

    function speak(text) {
        try {
            if (!window.speechSynthesis) return;
            window.speechSynthesis.cancel();
            var utter = new SpeechSynthesisUtterance(String(text).replace(/```[\s\S]*?```/g, ' كود ').slice(0, 700));
            utter.lang = 'ar-EG';
            var voices = window.speechSynthesis.getVoices() || [];
            for (var i = 0; i < voices.length; i += 1) {
                if (voices[i].lang && voices[i].lang.toLowerCase().indexOf('ar') === 0) {
                    utter.voice = voices[i];
                    break;
                }
            }
            window.speechSynthesis.speak(utter);
        } catch (e) { /* nothing */ }
    }

    function startMic() {
        var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!Recognition) {
            setNotes(['المايك مش متاح في المتصفح ده. استخدم زرار المايك في الكيبورد بتاعك.']);
            return;
        }
        try {
            var rec = new Recognition();
            rec.lang = 'ar-EG';
            rec.interimResults = true;
            rec.continuous = false;
            rec.onresult = function (event) {
                var text = '';
                for (var i = 0; i < event.results.length; i += 1) text += event.results[i][0].transcript;
                $('input').value = text;
            };
            rec.onerror = function () {
                setNotes(['المايك مش مسموح. ادّي الصفحة إذن المايك من إعدادات المتصفح.']);
            };
            rec.start();
            setStatus('بسمعك…');
        } catch (e) {
            setNotes(['المايك مش متاح.']);
        }
    }

    function copyText(text) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text);
                return;
            }
        } catch (e) { /* fall through */ }
        var area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
        area.remove();
    }

    /* ------------------------------------------------------------------ */
    /* tasks                                                              */
    /* ------------------------------------------------------------------ */
    function persistTasks() {
        store(K.tasks, tasks);
    }

    function renderTasks() {
        var list = $('taskList');
        list.innerHTML = '';
        tasks.forEach(function (task) {
            var li = document.createElement('li');
            if (task.done) li.className = 'done';
            var label = document.createElement('label');
            label.className = 'toggle';
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = !!task.done;
            cb.addEventListener('change', function () {
                task.done = cb.checked;
                persistTasks();
                renderTasks();
            });
            var span = document.createElement('span');
            span.className = 'tasktext';
            span.textContent = task.text;
            label.appendChild(cb);
            label.appendChild(span);
            li.appendChild(label);
            var del = document.createElement('button');
            del.type = 'button';
            del.className = 'linkish';
            del.textContent = 'شيل';
            del.addEventListener('click', function () {
                tasks = tasks.filter(function (t) { return t.id !== task.id; });
                persistTasks();
                renderTasks();
            });
            li.appendChild(del);
            list.appendChild(li);
        });
    }

    async function makePlan() {
        var open = tasks.filter(function (t) { return !t.done; }).map(function (t) { return '- ' + t.text; });
        var note = $('taskNote');
        var box = $('planBox');
        if (!open.length) {
            note.hidden = false;
            note.textContent = 'ضيف شوية مهام الأول وبعدين أخطط.';
            return;
        }
        var chain = availableChain();
        if (!chain.length) {
            note.hidden = false;
            note.textContent = 'مفيش مزود جاهز. حط مفتاح من الإعدادات.';
            return;
        }
        note.hidden = false;
        note.textContent = 'بخطط…';
        box.hidden = true;
        box.textContent = '';
        var prompt = 'دي مهامي النهاردة:\n' + open.join('\n') +
            '\n\nرتبها في خطة يوم واقعية بالمصري، حدد أولوية كل مهمة ووقت تقريبي، وابدأ بالأهم. خليها قصيرة.';
        for (var i = 0; i < chain.length; i += 1) {
            var pid = chain[i];
            try {
                box.hidden = false;
                box.textContent = '';
                var answer = await chatStream({
                    provider: pid,
                    model: (settings.models && settings.models[pid]) || PROVIDERS[pid].defaultModel,
                    apiKey: keys[pid],
                    messages: [
                        { role: 'system', content: 'إنت مساعد منظم، ردودك قصيرة وعملية.' },
                        { role: 'user', content: prompt }
                    ],
                    onText: function (piece) { box.textContent += piece; }
                });
                box.textContent = '';
                renderRich(box, answer);
                note.textContent = 'الخطة من ' + providerName(pid);
                return;
            } catch (e) {
                note.textContent = 'مش قادر أخطط دلوقتي: ' + (e && e.message ? e.message : e);
                box.hidden = true;
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* settings view                                                      */
    /* ------------------------------------------------------------------ */
    function renderSettings() {
        var host = $('view-settings');
        var order = (settings.order && settings.order.length ? settings.order : ORDER);
        var html = '';
        html += '<div class="note">المفاتيح بتفضل في الذاكرة بس، وبتتبعت للمزود بتاعها لوحده. لو فعّلت "احفظ المفاتيح" بتتكتب نص صريح في مساحة المتصفح على الموبايل ده، فأي حد يفتح المتصفح ده يقدر يقراها. بوليناشنز مش محتاج مفتاح خالص.</div>';
        html += '<h2>المزودين والمفاتيح</h2>';
        order.forEach(function (id, position) {
            var info = PROVIDERS[id];
            if (!info) return;
            var hasKey = !!(keys[id] || '').trim();
            html += '<div class="card" data-provider="' + id + '">';
            html += '<div class="card-head"><strong>' + (position + 1) + '. ' + info.label + '</strong>';
            html += '<span class="badge' + (info.keyless ? ' free' : '') + '">' +
                (info.keyless ? 'بدون مفتاح' : (hasKey ? 'المفتاح متسجل' : 'محتاج مفتاح')) + '</span></div>';
            html += '<p>' + info.limits + '</p>';
            if (!info.keyless) {
                html += '<div class="field"><label for="key-' + id + '">مفتاح ' + info.arabic + '</label>';
                html += '<input id="key-' + id + '" type="password" dir="ltr" autocomplete="off" placeholder="الصق المفتاح هنا" value="' + esc(keys[id] || '') + '" />';
                html += '<a href="' + info.signup + '" target="_blank" rel="noreferrer">هات مفتاح مجاني من هنا</a></div>';
            }
            var models = (settings.models && settings.models[id]) || info.defaultModel;
            var options = info.models.slice();
            if (options.indexOf(models) < 0) options.unshift(models);
            html += '<div class="field"><label for="model-' + id + '">الموديل</label><select id="model-' + id + '" dir="ltr">';
            options.forEach(function (m) {
                html += '<option value="' + m + '"' + (m === models ? ' selected' : '') + '>' + m + '</option>';
            });
            html += '</select></div>';
            html += '<div class="row">';
            html += '<button type="button" class="chip" data-act="models" data-id="' + id + '">حمّل الموديلات</button>';
            html += '<button type="button" class="chip" data-act="test" data-id="' + id + '">جرب الاتصال</button>';
            html += '<button type="button" class="chip" data-act="up" data-id="' + id + '">↑</button>';
            html += '<button type="button" class="chip" data-act="down" data-id="' + id + '">↓</button>';
            html += '</div>';
            html += '<p class="result" data-result="' + id + '"></p>';
            html += '</div>';
        });
        html += '<p class="hint">الترتيب من فوق لتحت هو ترتيب المحاولة: لو الأول وقف أو خلص حده، التطبيق بيجرب اللي بعده لوحده.</p>';

        html += '<h2>الشكل والسلوك</h2>';
        html += '<label class="toggle"><input type="checkbox" id="set-web"' + (settings.web ? ' checked' : '') + ' /> ابحث في الويب قبل كل رد</label><br/>';
        html += '<label class="toggle"><input type="checkbox" id="set-speak"' + (settings.speak ? ' checked' : '') + ' /> اقرأ الردود بصوت عالي لوحدها</label><br/>';
        html += '<label class="toggle"><input type="checkbox" id="set-keys"' + (settings.saveKeys ? ' checked' : '') + ' /> احفظ المفاتيح على الموبايل ده</label>';
        html += '<div class="field"><label for="set-persona">تعليمات دائمة للمساعد</label>';
        html += '<textarea id="set-persona" rows="3" dir="auto" placeholder="مثال: ردودي قصيرة، واكتب بالمصري، ونادّيني سيحا.">' +
            esc(settings.persona || '') + '</textarea></div>';

        html += '<h2>بيانات الموبايل</h2>';
        html += '<p class="hint">المحادثات والمهام بتتخزن على الموبايل ده بس.</p>';
        html += '<div class="row"><button type="button" class="chip" data-act="wipe">امسح المحادثات والإعدادات</button></div>';

        host.innerHTML = html;

        order.forEach(function (id) {
            var info = PROVIDERS[id];
            if (!info) return;
            var keyInput = $('key-' + id);
            if (keyInput) {
                keyInput.addEventListener('input', function () {
                    keys[id] = keyInput.value;
                    persistKeys();
                });
            }
            var select = $('model-' + id);
            if (select) {
                select.addEventListener('change', function () {
                    settings.models = settings.models || {};
                    settings.models[id] = select.value;
                    persistSettings();
                });
            }
        });

        var web = $('set-web');
        if (web) web.addEventListener('change', function () { settings.web = web.checked; persistSettings(); syncToggles(); });
        var speakBox = $('set-speak');
        if (speakBox) speakBox.addEventListener('change', function () { settings.speak = speakBox.checked; persistSettings(); });
        var keysBox = $('set-keys');
        if (keysBox) keysBox.addEventListener('change', function () {
            settings.saveKeys = keysBox.checked;
            persistSettings();
            persistKeys();
        });
        var persona = $('set-persona');
        if (persona) persona.addEventListener('input', function () { settings.persona = persona.value; persistSettings(); });

        host.querySelectorAll('[data-act]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                var id = btn.getAttribute('data-id');
                var act = btn.getAttribute('data-act');
                var result = id ? host.querySelector('[data-result="' + id + '"]') : null;
                if (act === 'models' && id) {
                    if (result) result.textContent = 'بحمّل…';
                    try {
                        var list = await listModels(id);
                        var select2 = $('model-' + id);
                        select2.innerHTML = '';
                        list.forEach(function (m) {
                            var opt = document.createElement('option');
                            opt.value = m;
                            opt.textContent = m;
                            select2.appendChild(opt);
                        });
                        settings.models = settings.models || {};
                        settings.models[id] = list[0];
                        persistSettings();
                        if (result) result.textContent = 'لقيت ' + list.length + ' موديل.';
                    } catch (e) {
                        if (result) result.textContent = String(e && e.message ? e.message : e);
                    }
                }
                if (act === 'test' && id) {
                    if (result) result.textContent = 'بجرب…';
                    try {
                        var answer = await chatStream({
                            provider: id,
                            model: (settings.models && settings.models[id]) || PROVIDERS[id].defaultModel,
                            apiKey: keys[id],
                            messages: [
                                { role: 'system', content: 'رد بكلمة واحدة بس.' },
                                { role: 'user', content: 'قول: تمام' }
                            ]
                        });
                        if (result) result.textContent = 'شغال: ' + answer.trim().slice(0, 60);
                    } catch (e2) {
                        if (result) result.textContent = 'مش شغال: ' + (e2 && e2.message ? e2.message : e2);
                    }
                }
                if ((act === 'up' || act === 'down') && id) {
                    var current = settings.order && settings.order.length ? settings.order.slice() : ORDER.slice();
                    var index = current.indexOf(id);
                    var target = act === 'up' ? index - 1 : index + 1;
                    if (index < 0 || target < 0 || target >= current.length) return;
                    current[index] = current[target];
                    current[target] = id;
                    settings.order = current;
                    persistSettings();
                    renderSettings();
                    updateProviderLine();
                }
                if (act === 'wipe') {
                    if (btn.dataset.confirm === '1') {
                        convs = [];
                        tasks = [];
                        keys = {};
                        settings = { order: ORDER.slice(), models: {}, web: true, speak: false, persona: '', saveKeys: false };
                        store(K.convs, []);
                        store(K.tasks, []);
                        store(K.keys, {});
                        persistSettings();
                        newConversation();
                        renderTasks();
                        renderSettings();
                        updateProviderLine();
                        return;
                    }
                    btn.dataset.confirm = '1';
                    btn.textContent = 'أيوه امسح كل حاجة (اضغط تاني)';
                    btn.classList.add('danger');
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* services view                                                      */
    /* ------------------------------------------------------------------ */
    function renderServices() {
        var host = $('view-services');
        var rows = [
            ['بيعمل إيه', ['المحرك الافتراضي للردود', 'ردود سريعة بحدود كبيرة', 'ردود + قراءة صور', 'موديلات مفتوحة مجانية', 'بحث في الويب وقراءة صفحات', 'موسوعة للمعلومات العامة']],
            ['محتاج مفتاح؟', ['لأ', 'أيوه', 'أيوه', 'أيوه', 'لأ', 'لأ']],
            ['محتاج بطاقة بنكية؟', ['لأ', 'لأ', 'لأ', 'لأ', 'لأ', 'لأ']],
            ['الحد الحقيقي', [
                'طلب واحد كل 15 ثانية، وأقصى 16 ألف حرف في الطلب',
                '30 طلب في الدقيقة، وألف طلب في اليوم، و8 آلاف توكن في الدقيقة',
                'موديل Lite: 15 طلب في الدقيقة و500 في اليوم. موديل Flash: 5 في الدقيقة و20 في اليوم',
                '20 طلب في الدقيقة، و50 طلب في اليوم للموديلات المجانية',
                '20 طلب في الدقيقة',
                'بحث وقراءة، وأقصى 4 نتايج للطلب'
            ]],
            ['بيوصل إزاي', ['اتصال مباشر من المتصفح، بدون مفتاح', 'من المتصفح بمفتاحك، عبر api.groq.com', 'من المتصفح بمفتاحك، عبر خدمة جوجل', 'من المتصفح بمفتاحك، عبر openrouter.ai', 'من المتصفح، عبر خدمة jina المجانية', 'من المتصفح، عبر ar.wikipedia.org']]
        ];
        var heads = ['بوليناشنز', 'جروك', 'جيميني', 'أوبن راوتر', 'jina للبحث', 'ويكيبيديا'];
        var html = '<h2>الخدمات المجانية اللي التطبيق بيستخدمها</h2>';
        html += '<p class="hint">الأرقام دي من صفحات المزودين نفسهم، اتقرت في 13 ديسمبر 2026، وممكن تتغير عندهم في أي وقت.</p>';
        html += '<div class="svc-cards">';
        heads.forEach(function (head, index) {
            html += '<div class="card"><div class="card-head"><strong>' + head + '</strong></div>';
            rows.forEach(function (row) {
                html += '<p><span class="svc-label">' + row[0] + ':</span> ' + row[1][index] + '</p>';
            });
            html += '</div>';
        });
        html += '</div>';
        html += '<table class="svc-table"><thead><tr><th>الخدمة</th>';
        heads.forEach(function (h) { html += '<th>' + h + '</th>'; });
        html += '</tr></thead><tbody>';
        rows.forEach(function (row) {
            html += '<tr><th>' + row[0] + '</th>';
            row[1].forEach(function (cell) { html += '<td>' + cell + '</td>'; });
            html += '</tr>';
        });
        html += '</tbody></table>';

        html += '<h2>إيه اللي بيخرج من الموبايل</h2>';
        html += '<ul class="plain">' +
            '<li>رسايلك وتاريخ المحادثة بيتبعتوا للمزود اللي بيرد بس، وهو بوليناشنز افتراضيًا.</li>' +
            '<li>لو المزود وقف، المحادثة بتتبعت للمزود اللي بعده في الترتيب، والتطبيق بيقولك لما ده يحصل.</li>' +
            '<li>لو بحث الويب شغال، كلمة البحث بتروح لخدمة jina المجانية، ولو مفيش نتايج بتروح لويكيبيديا.</li>' +
            '<li>نص أي ملف بترفعه بيتحط مع الرسالة. الصور بتروح لمزود بيقرا صور (جيميني بمفتاح).</li>' +
            '<li>مفيش تحليلات ولا تتبع، ومفيش سيرفر بتاعنا في النص: المتصفح بيكلم المزود على طول.</li>' +
            '<li>المفتاح مش بيتحفظ افتراضيًا، ومش بيتبعت لأي حد غير المزود بتاعه.</li>' +
            '</ul>';

        html += '<h2>فين التطبيق شغال وبيحفظ إيه</h2>';
        html += '<ul class="plain">' +
            '<li>الاستضافة: GitHub Pages، مجانية، من غير سيرفر ولا فاتورة شهرية.</li>' +
            '<li>التخزين: على الموبايل نفسه (مساحة المتصفح). مفيش قاعدة بيانات ولا حساب جديد.</li>' +
            '<li>الصوت: محرك الكلام في المتصفح للقراءة، ومايك الموبايل للكتابة بالكلام.</li>' +
            '<li>البحث: خدمة jina المجانية بتقرا نتايج البحث، وويكيبيديا كبديل.</li>' +
            '</ul>';

        html += '<h2>حاجات مش ممكن تتعمل مجانًا</h2>';
        html += '<ul class="plain">' +
            '<li>قراءة ملفات PDF جوه الصفحة محتاجة مكتبة كبيرة. البديل: حوّل الـ PDF لنص، أو ابعت صور الصفحات.</li>' +
            '<li>موديلات كبيرة زي GPT-5 وClaude كلها بفلوس. البديل المجاني: جروك وجيميني وأوبن راوتر بمفاتيح مجانية.</li>' +
            '<li>قراءة الصور محتاجة مفتاح جيميني، لأن بوليناشنز المجاني نص بس.</li>' +
            '<li>سيرفر خاص أو قاعدة بيانات: مرفوضة في شروطك، ومش محتاجينها.</li>' +
            '</ul>';
        html += '<div class="note warn"><strong>حاجات استبعدتها:</strong> Cerebras بقى بيطلب بطاقة بنكية عشان تجربه، فاستبعدته. وكذلك أي خدمة بتطلب بطاقة أو اشتراك.</div>';
        host.innerHTML = html;
    }

    /* ------------------------------------------------------------------ */
    /* tabs + wiring                                                      */
    /* ------------------------------------------------------------------ */
    function showTab(name) {
        ['chat', 'tasks', 'services', 'settings'].forEach(function (tab) {
            $('view-' + tab).hidden = tab !== name;
        });
        Array.prototype.forEach.call(document.querySelectorAll('#tabs a'), function (a) {
            a.classList.toggle('is-active', a.getAttribute('data-tab') === name);
        });
        if (name === 'settings') renderSettings();
        if (name === 'services') renderServices();
        if (name === 'tasks') renderTasks();
    }

    function syncToggles() {
        var web = $('webToggle');
        if (web) web.checked = !!settings.web;
    }

    function wire() {
        $('newConv').addEventListener('click', newConversation);
        $('sendBtn').addEventListener('click', function () { send(); });
        $('stopBtn').addEventListener('click', function () {
            if (abortRef) abortRef.abort();
        });
        $('input').addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send();
            }
        });
        $('webToggle').addEventListener('change', function () {
            settings.web = $('webToggle').checked;
            persistSettings();
        });
        $('attachBtn').addEventListener('click', function () { $('fileInput').click(); });
        $('fileInput').addEventListener('change', function (event) {
            addFiles(event.target.files);
            event.target.value = '';
        });
        $('micBtn').addEventListener('click', startMic);
        $('taskAdd').addEventListener('click', addTask);
        $('taskInput').addEventListener('keydown', function (event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                addTask();
            }
        });
        $('planBtn').addEventListener('click', makePlan);
        Array.prototype.forEach.call(document.querySelectorAll('#tabs a'), function (a) {
            a.addEventListener('click', function () {
                showTab(a.getAttribute('data-tab'));
            });
        });
    }

    function addTask() {
        var input = $('taskInput');
        var text = (input.value || '').trim();
        if (!text) return;
        tasks.push({ id: uid('t'), text: text, done: false });
        persistTasks();
        input.value = '';
        renderTasks();
    }

    function boot() {
        if (!settings.saveKeys) store(K.keys, {});
        if (!convs.length) {
            convs = [{ id: uid('c'), title: 'محادثة جديدة', updated: Date.now(), messages: [] }];
            activeId = convs[0].id;
        }
        if (!activeId) activeId = convs[0].id;
        wire();
        syncToggles();
        renderConvList();
        renderMessages();
        renderTasks();
        updateProviderLine();
        var hash = (location.hash || '#chat').replace('#', '');
        showTab(['chat', 'tasks', 'services', 'settings'].indexOf(hash) >= 0 ? hash : 'chat');
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').catch(function () { /* offline shell is optional */ });
        }
    }

    document.addEventListener('DOMContentLoaded', boot);
})();
