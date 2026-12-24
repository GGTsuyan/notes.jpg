/*
 * notes.jpg offline study guide runtime.
 *
 * Plain ES2019, no dependencies, inlined into the exported .html file and allowed by a
 * hash-based Content-Security-Policy. Reads the study data from the inert JSON block
 * (#notesjpg-data, type application/json) — and pre-rendered MathML as data from #notesjpg-math —
 * and builds every element with
 * DOM APIs (createElement / textContent). Data is never parsed as HTML. The page makes no
 * network requests. Progress is kept in localStorage when the browser allows it.
 */
(function () {
  'use strict';

  var doc = document;
  var STORAGE_VERSION = 1;
  var TAB_IDS = ['summary', 'flashcards', 'quiz', 'mindmap'];
  var ROOT_ID = 'notesjpg-root';

  // ---------------------------------------------------------------- hardening (D47, D48)

  /**
   * In the notes.jpg polyglot the 6 JPEG bytes before the doctype make the parser open <body>
   * early, so a CSP <meta> in the markup is ignored. The policy is then carried in
   * <meta name="notesjpg-csp"> and installed into <head> here, before the parser reaches any
   * bytes after this script (the PDF/ZIP part of the file). In the standalone .html the
   * policy is already in <head> and nothing happens.
   */
  function installPolicy() {
    var head = doc.head;
    if (!head) return;
    var metas = head.getElementsByTagName('meta');
    for (var i = 0; i < metas.length; i++) {
      if (str(metas[i].httpEquiv).toLowerCase() === 'content-security-policy') return;
    }
    var source = doc.querySelector('meta[name="notesjpg-csp"]');
    var policy = source ? str(source.getAttribute('content')) : '';
    if (!policy) return;
    var meta = doc.createElement('meta');
    meta.httpEquiv = 'Content-Security-Policy';
    meta.content = policy;
    head.appendChild(meta);
  }

  var OWN_IDS = {
    'notesjpg-root': true,
    'notesjpg-style': true,
    'notesjpg-data': true,
    'notesjpg-math': true,
    'notesjpg-app': true,
  };

  function isOwnNode(node) {
    if (node.nodeType !== 1) return false;
    if (OWN_IDS[node.id] === true) return true;
    var tag = node.nodeName.toLowerCase();
    return tag === 'meta' || tag === 'title';
  }

  function removeNode(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
  }

  function toArray(list) {
    return Array.prototype.slice.call(list);
  }

  /**
   * Removes every node that isn't part of the study guide: the text the JPEG header bytes turn
   * into, the image data comment, and anything after </html> (D47). Runs at start-up and again
   * once parsing has finished.
   */
  function scrub() {
    var html = doc.documentElement;
    if (!html) return;
    toArray(doc.childNodes).forEach(function (node) {
      if (node !== html && node.nodeType !== 10) removeNode(node);
    });
    toArray(html.childNodes).forEach(function (node) {
      if (node !== doc.head && node !== doc.body) removeNode(node);
    });
    [doc.head, doc.body].forEach(function (parent) {
      if (!parent) return;
      toArray(parent.childNodes).forEach(function (node) {
        if (!isOwnNode(node)) removeNode(node);
      });
    });
  }

  installPolicy();
  scrub();
  doc.addEventListener('DOMContentLoaded', scrub);
  window.addEventListener('load', scrub);

  // ---------------------------------------------------------------- helpers

  /**
   * el('p', { className: 'x', text: 'hi', attrs: { id: 'y' }, on: { click: fn } }, [children])
   * `text` always goes through textContent.
   */
  function el(tag, opts, children) {
    var node = doc.createElement(tag);
    applyOpts(node, opts);
    append(node, children);
    return node;
  }

  var svgNs = (function () {
    var probe = doc.getElementById('notesjpg-svg-ns');
    return probe ? probe.namespaceURI : null;
  })();

  function svg(tag, attrs, children) {
    var node = doc.createElementNS(svgNs, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        node.setAttribute(key, String(attrs[key]));
      });
    }
    append(node, children);
    return node;
  }

  // ---------------------------------------------------------------- math (D94)

  /**
   * Equations arrive pre-rendered by the server as MathML in a second inert JSON block
   * (#notesjpg-math): for each study string that contains math, its pieces — text, or
   * [display, tree] where tree = [tag, attributes, ...children]. Elements are built with
   * createElementNS from an allowlist of MathML tags and attributes; text goes through text
   * nodes. Strings without an entry (or any malformed entry) are shown as plain text.
   */
  var mathNs = (function () {
    var probe = doc.getElementById('notesjpg-math-ns');
    return probe ? probe.namespaceURI : null;
  })();

  var MATH_TAGS = {};
  'math mrow mi mn mo ms mtext mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd mpadded mphantom mstyle menclose merror semantics'
    .split(' ')
    .forEach(function (t) {
      MATH_TAGS[t] = true;
    });
  var MATH_ATTRS = {};
  'display displaystyle scriptlevel mathvariant fence form stretchy separator lspace rspace movablelimits accent accentunder largeop symmetric minsize maxsize width height depth voffset linethickness columnalign rowalign columnspacing rowspacing columnlines rowlines frame notation columnspan rowspan mathsize'
    .split(' ')
    .forEach(function (a) {
      MATH_ATTRS[a] = true;
    });

  var mathIndex = (function () {
    try {
      var source = doc.getElementById('notesjpg-math');
      var parsed = JSON.parse(source ? source.textContent : '');
      return parsed && parsed.v === 1 && parsed.s && typeof parsed.s === 'object' ? parsed.s : {};
    } catch (_err) {
      return {};
    }
  })();

  /** Same key as the server: FNV-1a of the UTF-16 code units, base 36, plus the length. */
  function mathKey(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36) + '.' + text.length.toString(36);
  }

  function mathElement(tree, depth) {
    if (typeof tree === 'string') return doc.createTextNode(tree);
    if (!Array.isArray(tree) || depth > 64 || !MATH_TAGS[tree[0]]) return null;
    var attrs = tree[1];
    if (!attrs || typeof attrs !== 'object') return null;
    var node = doc.createElementNS(mathNs, tree[0]);
    var keys = Object.keys(attrs);
    for (var k = 0; k < keys.length; k++) {
      if (MATH_ATTRS[keys[k]] === true && typeof attrs[keys[k]] === 'string')
        node.setAttribute(keys[k], attrs[keys[k]]);
    }
    for (var i = 2; i < tree.length; i++) {
      var child = mathElement(tree[i], depth + 1);
      if (!child) return null;
      node.appendChild(child);
    }
    return node;
  }

  /** The nodes for a string with math, or null to show it as plain text. */
  function richNodes(text) {
    if (!mathNs || text.indexOf('$') < 0 && text.indexOf('\\') < 0) return null;
    var key = mathKey(text);
    if (!Object.prototype.hasOwnProperty.call(mathIndex, key)) return null;
    var pieces = mathIndex[key];
    if (!Array.isArray(pieces)) return null;
    var nodes = [];
    for (var i = 0; i < pieces.length; i++) {
      var piece = pieces[i];
      if (typeof piece === 'string') {
        nodes.push(doc.createTextNode(piece));
        continue;
      }
      if (!Array.isArray(piece) || piece[1] === undefined || !Array.isArray(piece[1])) return null;
      if (piece[1][0] !== 'math') return null;
      var math = mathElement(piece[1], 0);
      if (!math) return null;
      var wrap = doc.createElement('span');
      wrap.className = piece[0] === 1 ? 'math math-display' : 'math';
      wrap.appendChild(math);
      nodes.push(wrap);
    }
    return nodes;
  }

  function setRich(node, text) {
    var nodes = richNodes(text);
    if (!nodes) {
      node.textContent = text;
      return;
    }
    clear(node);
    nodes.forEach(function (n) {
      node.appendChild(n);
    });
  }

  function applyOpts(node, opts) {
    if (!opts) return;
    if (opts.className) node.className = opts.className;
    if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
    if (opts.rich !== undefined && opts.rich !== null) setRich(node, String(opts.rich));
    if (opts.attrs) {
      Object.keys(opts.attrs).forEach(function (key) {
        var value = opts.attrs[key];
        if (value === false || value === null || value === undefined) return;
        node.setAttribute(key, value === true ? '' : String(value));
      });
    }
    if (opts.on) {
      Object.keys(opts.on).forEach(function (type) {
        node.addEventListener(type, opts.on[type]);
      });
    }
  }

  function append(node, children) {
    if (children === undefined || children === null) return;
    if (!Array.isArray(children)) children = [children];
    children.forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
    });
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function str(value) {
    return typeof value === 'string'
      ? value
      : value === undefined || value === null
        ? ''
        : String(value);
  }

  function arr(value) {
    return Array.isArray(value) ? value : [];
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function letter(i) {
    return String.fromCharCode(65 + i);
  }

  /** Small line icons (paths only, drawn with currentColor). */
  var ICONS = {
    left: 'M15 18l-6-6 6-6',
    right: 'M9 18l6-6-6-6',
    shuffle: 'M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
    rotate: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    chevron: 'M9 6l6 6-6 6',
  };

  function icon(name, className) {
    return svg(
      'svg',
      {
        viewBox: '0 0 24 24',
        class: className || 'icon',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      [svg('path', { d: ICONS[name] })],
    );
  }

  /** 32-bit FNV-1a, hex. Used for the progress storage key. */
  function hash(input) {
    var h = 0x811c9dc5;
    for (var i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    var tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function isCoarsePointer() {
    return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  // ---------------------------------------------------------------- data

  var root = doc.getElementById(ROOT_ID);
  if (!root) return;
  // The <noscript> note and the SVG namespace probe have done their job.
  clear(root);
  var data;
  try {
    var source = doc.getElementById('notesjpg-data');
    data = JSON.parse(source ? source.textContent : '');
    if (!data || typeof data !== 'object') throw new Error('not an object');
  } catch (_err) {
    append(
      root,
      el('p', {
        className: 'fatal',
        text: 'This study guide’s data couldn’t be read. The file may be damaged.',
      }),
    );
    return;
  }

  var title = str(data.title) || 'Study notes';

  // The polyglot's <html> tag (in the JPEG header) has no lang attribute.
  if (!doc.documentElement.getAttribute('lang')) {
    var lang = str(arr(data.language)[0]).trim();
    doc.documentElement.setAttribute(
      'lang',
      /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang) ? lang : 'en',
    );
  }
  var topics = arr(data.topics);
  var definitions = arr(data.definitions);
  var pages = arr(data.pages);
  var warnings = arr(data.warnings);
  var cards = arr(data.flashcards).filter(function (c) {
    return c && str(c.id) && str(c.front);
  });
  var questions = arr(data.quiz).filter(function (q) {
    var choices = q ? arr(q.choices) : [];
    return (
      q && str(q.id) && choices.length >= 2 && q.answerIndex >= 0 && q.answerIndex < choices.length
    );
  });
  var mindMap = data.mindMap && typeof data.mindMap === 'object' ? data.mindMap : null;

  var topicTitles = {};
  topics.forEach(function (t) {
    if (t && t.id) topicTitles[t.id] = str(t.title);
  });
  var cardById = {};
  cards.forEach(function (c) {
    cardById[c.id] = c;
  });
  var questionById = {};
  questions.forEach(function (q) {
    questionById[q.id] = q;
  });

  // ---------------------------------------------------------------- progress (localStorage)

  var storageKey =
    'notesjpg:progress:v' + STORAGE_VERSION + ':' + hash(str(data.createdAt) || title);

  var storage = (function () {
    try {
      var s = window.localStorage;
      var probe = '__notesjpg_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch (_err) {
      return null; // file:// in some browsers, private mode, disabled storage
    }
  })();

  function freshProgress() {
    return {
      v: STORAGE_VERSION,
      tab: 'summary',
      marks: {},
      deck: { order: null, index: 0, reviewOnly: false },
      quiz: null,
    };
  }

  /** Loads saved progress, keeping only values that still match this document. */
  function loadProgress() {
    var p = freshProgress();
    if (!storage) return p;
    var saved;
    try {
      saved = JSON.parse(storage.getItem(storageKey) || 'null');
    } catch (_err) {
      return p;
    }
    if (!saved || typeof saved !== 'object' || saved.v !== STORAGE_VERSION) return p;

    if (TAB_IDS.indexOf(saved.tab) >= 0) p.tab = saved.tab;

    if (saved.marks && typeof saved.marks === 'object') {
      Object.keys(saved.marks).forEach(function (id) {
        var mark = saved.marks[id];
        if (cardById[id] && (mark === 'known' || mark === 'review')) p.marks[id] = mark;
      });
    }

    var deck = saved.deck;
    if (deck && typeof deck === 'object') {
      if (Array.isArray(deck.order) && sameIds(deck.order, cards))
        p.deck.order = deck.order.slice();
      p.deck.reviewOnly = deck.reviewOnly === true;
      if (typeof deck.index === 'number' && deck.index >= 0) p.deck.index = Math.floor(deck.index);
    }

    var quiz = saved.quiz;
    if (quiz && typeof quiz === 'object' && Array.isArray(quiz.ids) && quiz.ids.length > 0) {
      var ids = quiz.ids.filter(function (id) {
        return Boolean(questionById[id]);
      });
      if (ids.length === quiz.ids.length) {
        var answers = {};
        if (quiz.answers && typeof quiz.answers === 'object') {
          ids.forEach(function (id) {
            var a = quiz.answers[id];
            if (typeof a === 'number' && a >= 0 && a < questionById[id].choices.length)
              answers[id] = a;
          });
        }
        p.quiz = {
          ids: ids,
          index: Math.min(Math.max(0, Math.floor(Number(quiz.index) || 0)), ids.length - 1),
          answers: answers,
          done: quiz.done === true,
          missedRound: quiz.missedRound === true,
        };
      }
    }
    return p;
  }

  function sameIds(order, items) {
    if (order.length !== items.length) return false;
    var seen = {};
    for (var i = 0; i < order.length; i++) {
      if (!cardById[order[i]] || seen[order[i]]) return false;
      seen[order[i]] = true;
    }
    return true;
  }

  var progress = loadProgress();

  function save() {
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify(progress));
    } catch (_err) {
      // Quota or permission problems: progress simply isn't kept.
    }
  }

  // ---------------------------------------------------------------- shell

  var live = el('div', { className: 'sr-only', attrs: { 'aria-live': 'polite', role: 'status' } });
  function announce(message) {
    live.textContent = '';
    window.setTimeout(function () {
      live.textContent = message;
    }, 30);
  }

  var subject = str(data.subject).trim();
  var metaParts = [];
  if (topics.length) metaParts.push(plural(topics.length, 'topic', 'topics'));
  if (cards.length) metaParts.push(plural(cards.length, 'flashcard', 'flashcards'));
  if (questions.length) metaParts.push(plural(questions.length, 'question', 'questions'));
  var updated = new Date(str(data.updatedAt));
  if (!isNaN(updated.getTime())) {
    try {
      metaParts.push(
        'Updated\u00a0' +
          updated
            .toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            })
            .replace(/ /g, '\u00a0'),
      );
    } catch (_err) {
      // ignore locale problems
    }
  }

  var masthead = el('header', { className: 'masthead' }, [
    el('p', { className: 'brand', text: 'notes.jpg' }),
    el('h1', { text: title }),
    subject ? el('p', { className: 'subject', text: subject }) : null,
    metaParts.length ? el('p', { className: 'meta', text: metaParts.join(' · ') }) : null,
  ]);

  var TAB_LABELS = {
    summary: 'Summary',
    flashcards: 'Flashcards',
    quiz: 'Quiz',
    mindmap: 'Mind map',
  };
  var TAB_COUNTS = { flashcards: cards.length, quiz: questions.length };

  var tablist = el('div', {
    className: 'tablist',
    attrs: { role: 'tablist', 'aria-label': 'Study modes' },
  });
  var tabs = {};
  var panels = {};
  var rendered = {};

  TAB_IDS.forEach(function (id) {
    var tab = el(
      'button',
      {
        className: 'tab',
        attrs: {
          type: 'button',
          role: 'tab',
          id: 'tab-' + id,
          'aria-controls': 'panel-' + id,
          'aria-selected': 'false',
          tabindex: '-1',
          'data-tab': id,
        },
        on: {
          click: function () {
            selectTab(id, false);
          },
        },
      },
      [
        TAB_LABELS[id],
        TAB_COUNTS[id]
          ? el('span', {
              className: 'count',
              text: TAB_COUNTS[id],
              attrs: { 'aria-hidden': 'true' },
            })
          : null,
      ],
    );
    tabs[id] = tab;
    tablist.appendChild(tab);
    panels[id] = el('section', {
      className: 'panel',
      attrs: {
        role: 'tabpanel',
        id: 'panel-' + id,
        'aria-labelledby': 'tab-' + id,
        tabindex: '0',
        hidden: true,
      },
    });
  });

  tablist.addEventListener('keydown', function (event) {
    var index = TAB_IDS.indexOf(currentTab);
    var next = null;
    if (event.key === 'ArrowRight') next = TAB_IDS[(index + 1) % TAB_IDS.length];
    else if (event.key === 'ArrowLeft')
      next = TAB_IDS[(index - 1 + TAB_IDS.length) % TAB_IDS.length];
    else if (event.key === 'Home') next = TAB_IDS[0];
    else if (event.key === 'End') next = TAB_IDS[TAB_IDS.length - 1];
    if (next) {
      event.preventDefault();
      selectTab(next, true);
    }
  });

  var main = el(
    'main',
    null,
    TAB_IDS.map(function (id) {
      return panels[id];
    }),
  );

  var footer = buildFooter();

  append(root, [
    el('div', { className: 'page' }, [
      masthead,
      el('nav', { className: 'tabbar', attrs: { 'aria-label': 'Study modes' } }, tablist),
      main,
      footer,
    ]),
    live,
  ]);
  doc.title = title;

  var currentTab = null;

  function selectTab(id, focus) {
    if (TAB_IDS.indexOf(id) < 0) id = 'summary';
    var changed = currentTab !== id;
    currentTab = id;
    TAB_IDS.forEach(function (other) {
      var active = other === id;
      tabs[other].setAttribute('aria-selected', active ? 'true' : 'false');
      tabs[other].setAttribute('tabindex', active ? '0' : '-1');
      panels[other].hidden = !active;
    });
    if (!rendered[id]) {
      rendered[id] = true;
      RENDER[id]();
    } else if (id === 'mindmap') {
      mindMapView.onShow();
    }
    if (focus) tabs[id].focus();
    if (changed && progress.tab !== id) {
      progress.tab = id;
      save();
    }
  }

  // ---------------------------------------------------------------- summary

  function renderSummary() {
    var panel = panels.summary;
    clear(panel);

    var visibleWarnings = warnings.filter(function (w) {
      return w && str(w.message);
    });
    if (visibleWarnings.length) {
      panel.appendChild(
        el('aside', { className: 'notice', attrs: { 'aria-label': 'Reading notes' } }, [
          el('p', {
            className: 'notice-title',
            text: 'Some parts of the original notes were hard to read',
          }),
          el(
            'ul',
            null,
            visibleWarnings.map(function (w) {
              return el('li', { text: str(w.message) });
            }),
          ),
        ]),
      );
    }

    var topicsSection = el(
      'section',
      { className: 'section', attrs: { 'aria-labelledby': 'h-topics' } },
      [el('h2', { className: 'section-title', text: 'Topics', attrs: { id: 'h-topics' } })],
    );
    if (!topics.length)
      topicsSection.appendChild(el('p', { className: 'empty', text: 'No topics in these notes.' }));
    topics.forEach(function (topic, i) {
      var points = arr(topic.keyPoints).filter(function (p) {
        return str(p).trim();
      });
      topicsSection.appendChild(
        el('article', { className: 'topic' }, [
          el('span', {
            className: 'topic-num',
            text: String(i + 1),
            attrs: { 'aria-hidden': 'true' },
          }),
          el('div', null, [
            el('h3', { rich: str(topic.title) }),
            str(topic.summary).trim()
              ? el('p', { className: 'topic-summary', rich: str(topic.summary) })
              : null,
            points.length
              ? el(
                  'ul',
                  { className: 'points', attrs: { 'aria-label': 'Key points' } },
                  points.map(function (p) {
                    return el('li', { rich: str(p) });
                  }),
                )
              : null,
          ]),
        ]),
      );
    });
    panel.appendChild(topicsSection);

    if (definitions.length) {
      var dl = el('dl');
      definitions.forEach(function (d) {
        var topicName = d.topicId ? topicTitles[d.topicId] : '';
        dl.appendChild(
          el('div', { className: 'glossary-row' }, [
            el('dt', { rich: str(d.term) }),
            el('dd', null, [
              el('span', { rich: str(d.definition) }),
              topicName ? el('span', { className: 'glossary-topic', text: topicName }) : null,
            ]),
          ]),
        );
      });
      panel.appendChild(
        el('section', { className: 'section', attrs: { 'aria-labelledby': 'h-glossary' } }, [
          el('h2', { className: 'section-title', text: 'Glossary', attrs: { id: 'h-glossary' } }),
          dl,
        ]),
      );
    }

    var withText = pages.filter(function (p) {
      return p && (str(p.extractedText).trim() || arr(p.unclearSegments).length);
    });
    if (withText.length) {
      var sources = el(
        'section',
        { className: 'section', attrs: { 'aria-labelledby': 'h-sources' } },
        [
          el('h2', {
            className: 'section-title',
            text: 'Original notes',
            attrs: { id: 'h-sources' },
          }),
        ],
      );
      pages.forEach(function (p, i) {
        if (withText.indexOf(p) < 0) return;
        var unclear = arr(p.unclearSegments).filter(function (s) {
          return str(s).trim();
        });
        var flag =
          p.confidence === 'low'
            ? 'Hard to read'
            : p.confidence === 'medium' || unclear.length
              ? 'Some parts unclear'
              : '';
        sources.appendChild(
          el('details', { className: 'source' }, [
            el('summary', null, [
              icon('chevron', 'icon chev'),
              el('span', { className: 'source-name' }, [
                'Page ' + (i + 1),
                str(p.sourceName)
                  ? el('span', { className: 'file', text: ' · ' + str(p.sourceName) })
                  : null,
              ]),
              flag ? el('span', { className: 'source-flag', text: flag }) : null,
            ]),
            el('div', { className: 'source-body' }, [
              str(p.extractedText).trim()
                ? el('pre', { className: 'source-text', rich: str(p.extractedText) })
                : el('p', { className: 'source-text', text: 'No text was read from this page.' }),
              unclear.length
                ? el('p', {
                    className: 'source-unclear',
                    text: 'Hard to read: ' + unclear.map(str).join(' · '),
                  })
                : null,
            ]),
          ]),
        );
      });
      panel.appendChild(sources);
    }
  }

  // ---------------------------------------------------------------- flashcards

  var deck = {
    flipped: false,
    els: null,
  };

  function deckOrder() {
    return (
      progress.deck.order ||
      cards.map(function (c) {
        return c.id;
      })
    );
  }

  function deckIds() {
    var order = deckOrder();
    if (!progress.deck.reviewOnly) return order;
    return order.filter(function (id) {
      return progress.marks[id] === 'review';
    });
  }

  function textSize(text) {
    var n = str(text).length;
    return n > 220 ? 'face-text long' : n > 90 ? 'face-text medium' : 'face-text';
  }

  function renderFlashcards() {
    var panel = panels.flashcards;
    clear(panel);
    panel.appendChild(el('h2', { className: 'panel-title print-only', text: 'Flashcards' }));

    if (!cards.length) {
      panel.appendChild(
        el('p', { className: 'empty', text: 'There are no flashcards in these notes.' }),
      );
      return;
    }

    var counts = el('p', { className: 'fc-counts', attrs: { 'aria-live': 'off' } });
    var reviewToggle = el('input', {
      attrs: { type: 'checkbox', id: 'fc-review-only' },
      on: {
        change: function () {
          progress.deck.reviewOnly = reviewToggle.checked;
          progress.deck.index = 0;
          deck.flipped = false;
          save();
          updateDeck();
          announce(reviewToggle.checked ? 'Showing cards that need review' : 'Showing all cards');
        },
      },
    });
    var shuffleBtn = el(
      'button',
      {
        className: 'btn btn-quiet',
        attrs: { type: 'button' },
        on: {
          click: function () {
            shuffleDeck();
          },
        },
      },
      [icon('shuffle'), el('span', { text: 'Shuffle' })],
    );
    var orderBtn = el(
      'button',
      {
        className: 'btn btn-quiet',
        attrs: { type: 'button' },
        on: {
          click: function () {
            progress.deck.order = null;
            progress.deck.index = 0;
            deck.flipped = false;
            save();
            updateDeck();
            announce('Cards back in their original order');
          },
        },
      },
      [icon('rotate'), el('span', { text: 'In order' })],
    );

    var meterKnown = el('span', { className: 'known' });
    var meterReview = el('span', { className: 'review' });

    var frontText = el('span', { className: 'face-text' });
    var backText = el('span', { className: 'face-text' });
    var frontStatus = el('span', { className: 'face-status' });
    var backStatus = el('span', { className: 'face-status' });
    var front = el('span', { className: 'face front' }, [
      el('span', { className: 'face-head' }, [el('span', { text: 'Question' }), frontStatus]),
      el('span', { className: 'face-body' }, frontText),
    ]);
    var back = el('span', { className: 'face back' }, [
      el('span', { className: 'face-head' }, [el('span', { text: 'Answer' }), backStatus]),
      el('span', { className: 'face-body' }, backText),
    ]);
    var card = el(
      'button',
      {
        className: 'card',
        attrs: { type: 'button', 'aria-describedby': 'fc-hint' },
        on: {
          click: function () {
            if (swipe.suppressClick) {
              swipe.suppressClick = false;
              return;
            }
            flip();
          },
        },
      },
      el('span', { className: 'card-inner' }, [front, back]),
    );
    var stage = el('div', { className: 'stage' }, card);
    var empty = el('div', { className: 'empty', attrs: { hidden: true } });

    var prev = el(
      'button',
      {
        className: 'btn btn-icon',
        attrs: { type: 'button', 'aria-label': 'Previous card' },
        on: {
          click: function () {
            move(-1);
          },
        },
      },
      icon('left'),
    );
    var next = el(
      'button',
      {
        className: 'btn btn-icon',
        attrs: { type: 'button', 'aria-label': 'Next card' },
        on: {
          click: function () {
            move(1);
          },
        },
      },
      icon('right'),
    );
    var pos = el('span', { className: 'fc-pos', attrs: { 'aria-live': 'polite' } });
    var reviewBtn = el('button', {
      className: 'btn mark-review',
      text: 'Needs review',
      attrs: { type: 'button', 'aria-pressed': 'false' },
      on: {
        click: function () {
          mark('review');
        },
      },
    });
    var knownBtn = el('button', {
      className: 'btn mark-known',
      text: 'Known',
      attrs: { type: 'button', 'aria-pressed': 'false' },
      on: {
        click: function () {
          mark('known');
        },
      },
    });

    var hint = el('p', {
      className: 'fc-hint',
      attrs: { id: 'fc-hint' },
      text: isCoarsePointer()
        ? 'Tap the card to flip it · swipe to move'
        : 'Click the card or press Space to flip · ← → to move',
    });
    var controls = el('div', { className: 'fc-controls' }, [
      el('div', { className: 'fc-nav' }, [prev, pos, next]),
      el(
        'div',
        { className: 'fc-mark', attrs: { role: 'group', 'aria-label': 'Mark this card' } },
        [reviewBtn, knownBtn],
      ),
    ]);

    var interactive = el('div', { className: 'no-print' }, [
      el('div', { className: 'fc-top' }, [
        counts,
        el('div', { className: 'fc-tools' }, [
          el('label', { className: 'toggle', attrs: { for: 'fc-review-only' } }, [
            reviewToggle,
            'Review only',
          ]),
          shuffleBtn,
          orderBtn,
        ]),
      ]),
      el('div', { className: 'fc-meter', attrs: { 'aria-hidden': 'true' } }, [
        meterKnown,
        meterReview,
      ]),
      stage,
      empty,
      hint,
      controls,
    ]);
    panel.appendChild(interactive);

    // Print: every card, front and back.
    panel.appendChild(
      el(
        'div',
        { className: 'print-only' },
        cards.map(function (c) {
          return el('div', { className: 'print-card' }, [
            el('div', { rich: str(c.front) }),
            el('div', { rich: str(c.back) }),
          ]);
        }),
      ),
    );

    var swipe = { x: 0, y: 0, active: false, suppressClick: false };
    stage.addEventListener(
      'touchstart',
      function (event) {
        if (event.touches.length !== 1) return;
        swipe.active = true;
        swipe.x = event.touches[0].clientX;
        swipe.y = event.touches[0].clientY;
      },
      { passive: true },
    );
    stage.addEventListener('touchend', function (event) {
      if (!swipe.active) return;
      swipe.active = false;
      var t = event.changedTouches[0];
      var dx = t.clientX - swipe.x;
      var dy = t.clientY - swipe.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        swipe.suppressClick = true;
        window.setTimeout(function () {
          swipe.suppressClick = false;
        }, 400);
        move(dx < 0 ? 1 : -1);
      }
    });

    deck.els = {
      counts: counts,
      reviewToggle: reviewToggle,
      orderBtn: orderBtn,
      meterKnown: meterKnown,
      meterReview: meterReview,
      card: card,
      stage: stage,
      empty: empty,
      front: front,
      back: back,
      frontText: frontText,
      backText: backText,
      frontStatus: frontStatus,
      backStatus: backStatus,
      prev: prev,
      next: next,
      pos: pos,
      reviewBtn: reviewBtn,
      knownBtn: knownBtn,
      hint: hint,
      controls: controls,
    };
    updateDeck();
  }

  function currentCard() {
    var ids = deckIds();
    if (!ids.length) return null;
    return cardById[ids[progress.deck.index]] || null;
  }

  function updateDeck() {
    var e = deck.els;
    if (!e) return;
    var ids = deckIds();
    if (progress.deck.index >= ids.length) progress.deck.index = Math.max(0, ids.length - 1);

    var known = 0;
    var review = 0;
    cards.forEach(function (c) {
      if (progress.marks[c.id] === 'known') known++;
      else if (progress.marks[c.id] === 'review') review++;
    });
    var fresh = cards.length - known - review;
    // Only what there is to say: no "0 known · 0 to review".
    e.counts.textContent = [
      known ? known + ' known' : '',
      review ? review + ' to review' : '',
      fresh ? fresh + ' not marked' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    e.meterKnown.style.width = (known / cards.length) * 100 + '%';
    e.meterReview.style.width = (review / cards.length) * 100 + '%';
    e.reviewToggle.checked = progress.deck.reviewOnly;
    e.orderBtn.hidden = progress.deck.order === null;

    var c = currentCard();
    var hasCard = Boolean(c);
    e.stage.hidden = !hasCard;
    e.controls.hidden = !hasCard;
    e.hint.hidden = !hasCard;
    e.empty.hidden = hasCard;
    if (!hasCard) {
      e.empty.textContent = progress.deck.reviewOnly
        ? 'No cards are marked “Needs review”. Turn off “Review only” to see every card.'
        : 'There are no flashcards in these notes.';
      return;
    }

    setRich(e.frontText, str(c.front));
    e.frontText.className = textSize(c.front);
    setRich(e.backText, str(c.back));
    e.backText.className = textSize(c.back);
    var status = progress.marks[c.id] || '';
    var statusText = status === 'known' ? 'Known' : status === 'review' ? 'Needs review' : '';
    [e.frontStatus, e.backStatus].forEach(function (s) {
      s.textContent = statusText;
      s.className = 'face-status ' + status;
    });
    e.card.classList.toggle('flipped', deck.flipped);
    e.front.setAttribute('aria-hidden', deck.flipped ? 'true' : 'false');
    e.back.setAttribute('aria-hidden', deck.flipped ? 'false' : 'true');
    e.card.setAttribute(
      'aria-label',
      (deck.flipped ? 'Answer: ' : 'Question: ') + str(deck.flipped ? c.back : c.front),
    );
    e.pos.textContent = progress.deck.index + 1 + ' / ' + ids.length;
    e.prev.disabled = progress.deck.index === 0;
    e.next.disabled = progress.deck.index >= ids.length - 1;
    e.knownBtn.setAttribute('aria-pressed', status === 'known' ? 'true' : 'false');
    e.reviewBtn.setAttribute('aria-pressed', status === 'review' ? 'true' : 'false');
  }

  function flip() {
    if (!currentCard()) return;
    deck.flipped = !deck.flipped;
    updateDeck();
  }

  function move(delta) {
    var ids = deckIds();
    var target = progress.deck.index + delta;
    if (target < 0 || target >= ids.length) return;
    progress.deck.index = target;
    deck.flipped = false;
    save();
    updateDeck();
  }

  function mark(kind) {
    var c = currentCard();
    if (!c) return;
    if (progress.marks[c.id] === kind) {
      delete progress.marks[c.id];
      announce('Mark removed');
      save();
      updateDeck();
      return;
    }
    progress.marks[c.id] = kind;
    announce(kind === 'known' ? 'Marked as known' : 'Marked as needs review');
    var ids = deckIds();
    var stillInDeck = ids.indexOf(c.id) >= 0;
    // Move on to the next card (in "Review only", a card marked known leaves the deck instead).
    if (stillInDeck && progress.deck.index < ids.length - 1) progress.deck.index += 1;
    deck.flipped = false;
    save();
    updateDeck();
  }

  function shuffleDeck() {
    var order = cards.map(function (c) {
      return c.id;
    });
    for (var i = order.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    progress.deck.order = order;
    progress.deck.index = 0;
    deck.flipped = false;
    save();
    updateDeck();
    announce('Cards shuffled');
  }

  // ---------------------------------------------------------------- quiz

  var quizEls = null;

  function startQuiz(ids, missedRound) {
    progress.quiz = {
      ids: ids,
      index: 0,
      answers: {},
      done: false,
      missedRound: Boolean(missedRound),
    };
    save();
  }

  function quizState() {
    if (!progress.quiz) {
      startQuiz(
        questions.map(function (q) {
          return q.id;
        }),
        false,
      );
    }
    return progress.quiz;
  }

  function quizScore(state) {
    var correct = 0;
    var answered = 0;
    state.ids.forEach(function (id) {
      if (state.answers[id] === undefined) return;
      answered++;
      if (state.answers[id] === questionById[id].answerIndex) correct++;
    });
    return { correct: correct, answered: answered };
  }

  function renderQuiz() {
    var panel = panels.quiz;
    clear(panel);
    panel.appendChild(el('h2', { className: 'panel-title print-only', text: 'Quiz' }));
    if (!questions.length) {
      panel.appendChild(
        el('p', { className: 'empty', text: 'There are no quiz questions in these notes.' }),
      );
      return;
    }
    quizEls = { body: el('div', { className: 'no-print' }) };
    panel.appendChild(quizEls.body);
    panel.appendChild(
      el(
        'ol',
        { className: 'print-only' },
        questions.map(function (q, i) {
          return el('li', { className: 'print-q' }, [
            el('p', null, [i + 1 + '. ', el('span', { rich: str(q.question) })]),
            el(
              'ol',
              null,
              arr(q.choices).map(function (choice, ci) {
                return el('li', {
                  className: ci === q.answerIndex ? 'answer' : '',
                  rich: str(choice),
                });
              }),
            ),
            str(q.explanation).trim()
              ? el('p', { className: 'print-expl', rich: str(q.explanation) })
              : null,
          ]);
        }),
      ),
    );
    drawQuiz(null);
  }

  /** Redraws the quiz. `focus`: 'heading' (new question/result), 'next' (just answered) or null. */
  function drawQuiz(focus) {
    var state = quizState();
    var body = quizEls.body;
    clear(body);
    if (state.done) {
      drawResult(body, state, focus === 'heading');
      return;
    }
    var q = questionById[state.ids[state.index]];
    var chosen = state.answers[q.id];
    var answered = chosen !== undefined;
    var score = quizScore(state);

    var meter = el('span');
    meter.style.width = ((state.index + (answered ? 1 : 0)) / state.ids.length) * 100 + '%';

    var heading = el('h3', {
      className: 'qz-question',
      rich: str(q.question),
      attrs: { id: 'qz-question', tabindex: '-1' },
    });

    var choiceButtons = arr(q.choices).map(function (choice, i) {
      var cls = 'choice';
      var state2 = '';
      if (answered) {
        if (i === q.answerIndex) {
          cls += ' is-correct';
          state2 = i === chosen ? 'Your answer' : 'Correct answer';
        } else if (i === chosen) {
          cls += ' is-wrong';
          state2 = 'Your answer';
        } else {
          cls += ' is-muted';
        }
      }
      return el('li', null, [
        el(
          'button',
          {
            className: cls,
            attrs: { type: 'button', disabled: answered, 'data-choice': String(i) },
            on: {
              click: function () {
                answer(i);
              },
            },
          },
          [
            el('span', {
              className: 'choice-key',
              text: letter(i),
              attrs: { 'aria-hidden': 'true' },
            }),
            el('span', { className: 'choice-text', rich: str(choice) }),
            state2 ? el('span', { className: 'choice-state', text: state2 }) : null,
          ],
        ),
      ]);
    });

    var feedback = el('div', { className: 'feedback', attrs: { 'aria-live': 'polite' } });
    var actions = el('div', { className: 'qz-actions' });
    if (answered) {
      var right = chosen === q.answerIndex;
      append(feedback, [
        el('p', {
          className: 'verdict ' + (right ? 'good' : 'bad'),
          text: right
            ? 'Correct.'
            : 'Not quite. The answer is ' +
              letter(q.answerIndex) +
              ': ' +
              str(q.choices[q.answerIndex]) +
              '.',
        }),
        str(q.explanation).trim()
          ? el('p', { className: 'explanation', rich: str(q.explanation) })
          : null,
      ]);
      var last = state.index >= state.ids.length - 1;
      actions.appendChild(
        el('button', {
          className: 'btn btn-primary',
          text: last ? 'See results' : 'Next question',
          attrs: { type: 'button', id: 'qz-next' },
          on: {
            click: function () {
              if (last) state.done = true;
              else state.index += 1;
              save();
              drawQuiz('heading');
            },
          },
        }),
      );
    }

    append(body, [
      el('div', { className: 'qz-head' }, [
        el('span', {
          text:
            'Question ' +
            (state.index + 1) +
            ' of ' +
            state.ids.length +
            (state.missedRound ? ' · missed only' : ''),
        }),
        el('span', {
          text: score.correct + ' correct' + (score.answered ? ' of ' + score.answered : ''),
        }),
      ]),
      el('div', { className: 'qz-meter', attrs: { 'aria-hidden': 'true' } }, meter),
      heading,
      el('ol', { className: 'choices', attrs: { 'aria-label': 'Choices' } }, choiceButtons),
      feedback,
      actions,
      !answered && !isCoarsePointer()
        ? el('p', {
            className: 'qz-hint',
            text:
              'Press ' + letterRange(q.choices.length) + ' or 1–' + q.choices.length + ' to answer',
          })
        : null,
    ]);

    if (focus === 'next' && answered) {
      var nextBtn = doc.getElementById('qz-next');
      if (nextBtn) nextBtn.focus({ preventScroll: true });
    } else if (focus === 'heading') {
      heading.focus({ preventScroll: true });
    }
  }

  function letterRange(n) {
    return 'A–' + letter(n - 1);
  }

  function answer(i) {
    var state = quizState();
    if (state.done) return;
    var q = questionById[state.ids[state.index]];
    if (state.answers[q.id] !== undefined || i < 0 || i >= q.choices.length) return;
    state.answers[q.id] = i;
    save();
    drawQuiz('next');
  }

  function drawResult(body, state, focusHeading) {
    var score = quizScore(state);
    var total = state.ids.length;
    var missed = state.ids.filter(function (id) {
      return state.answers[id] !== questionById[id].answerIndex;
    });
    var pct = total ? Math.round((score.correct / total) * 100) : 0;
    var line =
      score.correct === total
        ? 'Every answer correct' + (state.missedRound ? ' this round.' : '. Well done.')
        : pct + '% correct · ' + plural(missed.length, 'question', 'questions') + ' to go over.';

    var scoreEl = el(
      'p',
      { className: 'result-score', attrs: { id: 'qz-result', tabindex: '-1' } },
      [String(score.correct), el('span', { className: 'of', text: ' / ' + total })],
    );

    var actions = el('div', { className: 'qz-actions' });
    if (missed.length) {
      actions.appendChild(
        el('button', {
          className: 'btn btn-primary',
          text: 'Retry missed (' + missed.length + ')',
          attrs: { type: 'button' },
          on: {
            click: function () {
              startQuiz(missed.slice(), true);
              drawQuiz('heading');
              announce('Retrying ' + plural(missed.length, 'missed question', 'missed questions'));
            },
          },
        }),
      );
    }
    actions.appendChild(
      el('button', {
        className: missed.length ? 'btn' : 'btn btn-primary',
        text: 'Retry all',
        attrs: { type: 'button' },
        on: {
          click: function () {
            startQuiz(
              questions.map(function (q) {
                return q.id;
              }),
              false,
            );
            drawQuiz('heading');
            announce('Quiz restarted');
          },
        },
      }),
    );

    append(body, [
      el('p', {
        className: 'result-label',
        text: state.missedRound ? 'Missed questions · result' : 'Result',
      }),
      scoreEl,
      el('p', { className: 'result-line', text: line }),
      actions,
      missed.length
        ? el('section', { className: 'missed', attrs: { 'aria-labelledby': 'h-missed' } }, [
            el('h3', { className: 'section-title', text: 'To go over', attrs: { id: 'h-missed' } }),
            el(
              'ol',
              null,
              missed.map(function (id) {
                var q = questionById[id];
                var yours = state.answers[id];
                return el('li', null, [
                  el('p', { className: 'missed-q', rich: str(q.question) }),
                  el('p', { className: 'missed-a' }, [
                    yours === undefined
                      ? el('span', { className: 'bad', text: 'Not answered' })
                      : el('span', { className: 'bad' }, [
                          'Your answer: ',
                          el('span', { rich: str(q.choices[yours]) }),
                        ]),
                    ' · ',
                    el('span', { className: 'good' }, [
                      'Correct: ',
                      el('span', { rich: str(q.choices[q.answerIndex]) }),
                    ]),
                  ]),
                  str(q.explanation).trim()
                    ? el('p', { className: 'missed-a', rich: str(q.explanation) })
                    : null,
                ]);
              }),
            ),
          ])
        : null,
    ]);
    if (focusHeading) scoreEl.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- mind map

  var MM = {
    padX: 12,
    padY: 7,
    lineH: { 1: 20, 2: 19, other: 18 },
    font: { 1: 15, 2: 14, other: 13 },
    maxChars: { 1: 26, 2: 26, other: 28 },
    gapX: 44,
    gapY: 10,
    gapBranch: 22,
    margin: 24,
  };

  var mindMapView = {
    scale: 1,
    userScaled: false,
    width: 0,
    height: 0,
    svg: null,
    canvas: null,
    scaleLabel: null,
    mode: 'map',
    onShow: function () {},
  };

  /** Normalizes the mind map into a plain tree (depth and size limited, labels as strings). */
  function mindMapTree() {
    if (!mindMap || !str(mindMap.label)) return null;
    var count = 0;
    function walk(node, depth) {
      count++;
      var children = [];
      if (depth < 8) {
        arr(node.children).forEach(function (child) {
          if (child && str(child.label) && count < 400) children.push(walk(child, depth + 1));
        });
      }
      return { label: str(node.label), depth: depth, children: children };
    }
    return walk(mindMap, 1);
  }

  function wrapLabel(label, maxChars) {
    var words = label.replace(/\s+/g, ' ').trim().split(' ');
    var lines = [];
    var line = '';
    words.forEach(function (word) {
      while (word.length > maxChars) {
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(word.slice(0, maxChars - 1) + '-');
        word = word.slice(maxChars - 1);
      }
      if (!line) line = word;
      else if ((line + ' ' + word).length <= maxChars) line += ' ' + word;
      else {
        lines.push(line);
        line = word;
      }
    });
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  function depthKey(depth) {
    return depth === 1 ? 1 : depth === 2 ? 2 : 'other';
  }

  function nodeClass(depth) {
    return 'mm-node d' + Math.min(depth, 3) + (depth >= 3 ? ' deep' : '');
  }

  /** Measures text with a hidden SVG (real font metrics); falls back to an estimate. */
  function makeMeasurer(container) {
    var probe = svg('svg', { class: 'mm-measure', 'aria-hidden': 'true' });
    container.appendChild(probe);
    var groups = {};
    return {
      width: function (text, depth) {
        var key = Math.min(depth, 3);
        if (!groups[key]) {
          var g = svg('g', { class: nodeClass(depth) });
          var t = svg('text');
          g.appendChild(t);
          probe.appendChild(g);
          groups[key] = t;
        }
        var node = groups[key];
        node.textContent = text;
        var w;
        try {
          w = node.getComputedTextLength();
        } catch (_err) {
          w = 0;
        }
        if (!w) w = text.length * MM.font[depthKey(depth)] * 0.56;
        return w;
      },
      done: function () {
        container.removeChild(probe);
      },
    };
  }

  /** Tidy horizontal tree: root on the left, each leaf on its own row, parents centred on children. */
  function layoutMindMap(tree, measure) {
    var nodes = [];
    var colWidth = [];
    (function size(node) {
      var key = depthKey(node.depth);
      node.lines = wrapLabel(node.label, MM.maxChars[key]);
      var textW = 0;
      node.lines.forEach(function (l) {
        textW = Math.max(textW, measure.width(l, node.depth));
      });
      node.w = Math.ceil(textW) + MM.padX * 2;
      node.h = node.lines.length * MM.lineH[key] + MM.padY * 2;
      colWidth[node.depth] = Math.max(colWidth[node.depth] || 0, node.w);
      nodes.push(node);
      node.children.forEach(size);
    })(tree);

    var colX = [];
    var x = MM.margin;
    for (var d = 1; d < colWidth.length; d++) {
      colX[d] = x;
      x += (colWidth[d] || 0) + MM.gapX;
    }
    var width = x - MM.gapX + MM.margin;

    function gapAfter(node) {
      return node.depth <= 2 ? MM.gapBranch : MM.gapY;
    }

    (function extent(node) {
      var span = 0;
      node.children.forEach(function (child, i) {
        span += extent(child) + (i > 0 ? gapAfter(child) : 0);
      });
      node.span = Math.max(node.h, span);
      node.childSpan = span;
      return node.span;
    })(tree);

    (function place(node, top) {
      node.x = colX[node.depth];
      if (!node.children.length) {
        node.y = top + (node.span - node.h) / 2;
        return;
      }
      var y = top + (node.span - node.childSpan) / 2;
      node.children.forEach(function (child, i) {
        if (i > 0) y += gapAfter(child);
        place(child, y);
        y += child.span;
      });
      var first = node.children[0];
      var last = node.children[node.children.length - 1];
      var center = (first.y + first.h / 2 + last.y + last.h / 2) / 2;
      node.y = Math.min(Math.max(center - node.h / 2, top), top + node.span - node.h);
    })(tree, MM.margin);

    return { nodes: nodes, width: Math.ceil(width), height: Math.ceil(tree.span + MM.margin * 2) };
  }

  function drawMindMapSvg(tree, layout) {
    var links = svg('g', { class: 'mm-links' });
    var nodesG = svg('g', { class: 'mm-nodes' });
    layout.nodes.forEach(function (node) {
      node.children.forEach(function (child) {
        var x1 = node.x + node.w;
        var y1 = node.y + node.h / 2;
        var x2 = child.x;
        var y2 = child.y + child.h / 2;
        var mid = x1 + (x2 - x1) / 2;
        links.appendChild(
          svg('path', {
            class: 'mm-link',
            d:
              'M' +
              x1 +
              ' ' +
              y1 +
              ' C' +
              mid +
              ' ' +
              y1 +
              ' ' +
              mid +
              ' ' +
              y2 +
              ' ' +
              x2 +
              ' ' +
              y2,
          }),
        );
      });
      var key = depthKey(node.depth);
      var g = svg('g', { class: nodeClass(node.depth) });
      g.appendChild(
        svg('rect', {
          x: node.x + 0.5,
          y: node.y + 0.5,
          width: node.w - 1,
          height: node.h - 1,
          rx: 8,
        }),
      );
      var text = svg('text', { x: node.x + MM.padX, y: node.y + MM.padY });
      node.lines.forEach(function (line, i) {
        var tspan = svg('tspan', {
          x: node.x + MM.padX,
          dy: i === 0 ? MM.lineH[key] * 0.72 : MM.lineH[key],
        });
        tspan.textContent = line;
        text.appendChild(tspan);
      });
      g.appendChild(text);
      g.appendChild(svg('title', null)).textContent = node.label;
      nodesG.appendChild(g);
    });
    return svg(
      'svg',
      {
        viewBox: '0 0 ' + layout.width + ' ' + layout.height,
        width: layout.width,
        height: layout.height,
        role: 'img',
        'aria-labelledby': 'mm-title',
      },
      [svg('title', { id: 'mm-title' }), links, nodesG],
    );
  }

  function outlineList(node) {
    var li = el('li', null, [el('span', { text: node.label })]);
    if (node.children.length) {
      li.appendChild(el('ul', null, node.children.map(outlineList)));
    }
    return li;
  }

  function renderMindMap() {
    var panel = panels.mindmap;
    clear(panel);
    panel.appendChild(el('h2', { className: 'panel-title print-only', text: 'Mind map' }));
    var tree = mindMapTree();
    if (!tree) {
      panel.appendChild(
        el('p', { className: 'empty', text: 'There is no mind map in these notes.' }),
      );
      return;
    }

    var mapBtn = el('button', { text: 'Map', attrs: { type: 'button', 'aria-pressed': 'true' } });
    var outlineBtn = el('button', {
      text: 'Outline',
      attrs: { type: 'button', 'aria-pressed': 'false' },
    });
    var scaleLabel = el('span', { className: 'mm-scale', attrs: { 'aria-live': 'polite' } });
    var zoomOut = el(
      'button',
      { className: 'btn btn-quiet btn-icon', attrs: { type: 'button', 'aria-label': 'Zoom out' } },
      icon('minus'),
    );
    var zoomIn = el(
      'button',
      { className: 'btn btn-quiet btn-icon', attrs: { type: 'button', 'aria-label': 'Zoom in' } },
      icon('plus'),
    );
    var fitBtn = el('button', {
      className: 'btn btn-quiet',
      text: 'Fit',
      attrs: { type: 'button' },
    });
    var zoom = el('div', { className: 'mm-zoom' }, [zoomOut, scaleLabel, zoomIn, fitBtn]);
    var canvas = el('div', {
      className: 'mm-canvas',
      attrs: { tabindex: '0', role: 'region', 'aria-label': 'Mind map (scroll to explore)' },
    });
    var hint = el('p', {
      className: 'mm-hint',
      text: isCoarsePointer()
        ? 'Scroll or drag to explore · switch to Outline for a list'
        : 'Drag to move around · use Outline for a list view',
    });
    var outline = el(
      'ul',
      { className: 'outline', attrs: { hidden: true, 'aria-label': 'Mind map outline' } },
      outlineList(tree),
    );

    var interactive = el('div', { className: 'no-print' }, [
      el('div', { className: 'mm-toolbar' }, [
        el(
          'div',
          { className: 'segmented', attrs: { role: 'group', 'aria-label': 'Mind map view' } },
          [mapBtn, outlineBtn],
        ),
        zoom,
      ]),
      canvas,
      hint,
      outline,
    ]);
    panel.appendChild(interactive);
    panel.appendChild(el('ul', { className: 'outline print-only' }, outlineList(tree)));

    var layout;
    var svgEl;

    /** Draws the map (again): node sizes come from the text's real width. */
    function draw() {
      var measure = makeMeasurer(root);
      layout = layoutMindMap(tree, measure);
      measure.done();
      var fresh = drawMindMapSvg(tree, layout);
      fresh.querySelector('title').textContent =
        'Mind map of ' + tree.label + ' (' + plural(layout.nodes.length, 'idea', 'ideas') + ')';
      if (svgEl) canvas.replaceChild(fresh, svgEl);
      else canvas.appendChild(fresh);
      svgEl = fresh;
      mindMapView.svg = svgEl;
      mindMapView.width = layout.width;
      mindMapView.height = layout.height;
    }
    draw();

    mindMapView.canvas = canvas;
    mindMapView.scaleLabel = scaleLabel;

    function fitScale() {
      var available = canvas.clientWidth - 2;
      if (!available) return 1;
      return Math.min(1, available / layout.width);
    }

    function setScale(scale, keepCenter) {
      scale = Math.min(2, Math.max(0.25, scale));
      var cx = 0.5;
      var cy = 0.5;
      if (keepCenter && canvas.scrollWidth) {
        cx = (canvas.scrollLeft + canvas.clientWidth / 2) / canvas.scrollWidth;
        cy = (canvas.scrollTop + canvas.clientHeight / 2) / canvas.scrollHeight;
      }
      mindMapView.scale = scale;
      svgEl.setAttribute('width', String(Math.round(layout.width * scale)));
      svgEl.setAttribute('height', String(Math.round(layout.height * scale)));
      scaleLabel.textContent = Math.round(scale * 100) + '%';
      if (keepCenter) {
        canvas.scrollLeft = cx * canvas.scrollWidth - canvas.clientWidth / 2;
        canvas.scrollTop = cy * canvas.scrollHeight - canvas.clientHeight / 2;
      }
      zoomOut.disabled = scale <= 0.25;
      zoomIn.disabled = scale >= 2;
    }

    function autoScale() {
      // Fit the whole map when that keeps labels readable; otherwise scroll sideways.
      var fit = fitScale();
      setScale(Math.max(fit, 0.7), false);
    }

    zoomIn.addEventListener('click', function () {
      mindMapView.userScaled = true;
      setScale(mindMapView.scale * 1.25, true);
    });
    zoomOut.addEventListener('click', function () {
      mindMapView.userScaled = true;
      setScale(mindMapView.scale / 1.25, true);
    });
    fitBtn.addEventListener('click', function () {
      mindMapView.userScaled = true;
      setScale(fitScale(), false);
    });

    function setMode(mode) {
      mindMapView.mode = mode;
      var isMap = mode === 'map';
      mapBtn.setAttribute('aria-pressed', isMap ? 'true' : 'false');
      outlineBtn.setAttribute('aria-pressed', isMap ? 'false' : 'true');
      canvas.hidden = !isMap;
      zoom.hidden = !isMap;
      hint.hidden = !isMap;
      outline.hidden = isMap;
      if (isMap && !mindMapView.userScaled) autoScale();
    }
    mapBtn.addEventListener('click', function () {
      setMode('map');
    });
    outlineBtn.addEventListener('click', function () {
      setMode('outline');
    });

    // Drag to pan with a mouse (touch already scrolls natively).
    var drag = null;
    canvas.addEventListener('mousedown', function (event) {
      if (event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, left: canvas.scrollLeft, top: canvas.scrollTop };
      canvas.classList.add('dragging');
      event.preventDefault();
    });
    window.addEventListener('mousemove', function (event) {
      if (!drag) return;
      canvas.scrollLeft = drag.left - (event.clientX - drag.x);
      canvas.scrollTop = drag.top - (event.clientY - drag.y);
    });
    window.addEventListener('mouseup', function () {
      if (!drag) return;
      drag = null;
      canvas.classList.remove('dragging');
    });
    canvas.addEventListener('keydown', function (event) {
      if (event.key === '+' || event.key === '=') {
        mindMapView.userScaled = true;
        setScale(mindMapView.scale * 1.25, true);
      } else if (event.key === '-') {
        mindMapView.userScaled = true;
        setScale(mindMapView.scale / 1.25, true);
      }
    });

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        if (!panels.mindmap.hidden && mindMapView.mode === 'map' && !mindMapView.userScaled)
          autoScale();
      }, 120);
    });

    mindMapView.onShow = function () {
      if (mindMapView.mode === 'map' && !mindMapView.userScaled) autoScale();
    };
    autoScale();

    // The embedded typeface is decoded after this script has run: measure again with it.
    if (doc.fonts && doc.fonts.load) {
      var labels = layout.nodes
        .map(function (node) {
          return node.label;
        })
        .join(' ');
      doc.fonts.load('500 14px "Schibsted Grotesk Variable"', labels).then(
        function () {
          draw();
          if (mindMapView.userScaled) setScale(mindMapView.scale, false);
          else autoScale();
        },
        function () {
          // The font couldn't be decoded: the first drawing stays.
        },
      );
    }
  }

  // ---------------------------------------------------------------- footer + reset

  function buildFooter() {
    var actions = el('div', { className: 'footer-actions' });
    function showIdle() {
      clear(actions);
      actions.appendChild(
        el('button', {
          className: 'btn btn-quiet',
          text: 'Reset progress',
          attrs: { type: 'button', id: 'reset-progress' },
          on: { click: showConfirm },
        }),
      );
    }
    function showConfirm() {
      clear(actions);
      var yes = el('button', {
        className: 'btn btn-quiet btn-danger',
        text: 'Reset',
        attrs: { type: 'button' },
        on: { click: resetProgress },
      });
      append(actions, [
        el('span', { className: 'confirm', text: 'Clear flashcard marks and quiz answers?' }),
        yes,
        el('button', {
          className: 'btn btn-quiet',
          text: 'Cancel',
          attrs: { type: 'button' },
          on: {
            click: function () {
              showIdle();
              var btn = doc.getElementById('reset-progress');
              if (btn) btn.focus();
            },
          },
        }),
      ]);
      yes.focus();
    }
    function resetProgress() {
      var tab = currentTab;
      progress = freshProgress();
      progress.tab = tab;
      deck.flipped = false;
      if (storage) {
        try {
          storage.removeItem(storageKey);
        } catch (_err) {
          // ignore
        }
      }
      save();
      if (rendered.flashcards) updateDeck();
      if (rendered.quiz) drawQuiz(null);
      showIdle();
      announce('Progress reset');
      var btn = doc.getElementById('reset-progress');
      if (btn) btn.focus();
    }
    showIdle();
    return el('footer', { className: 'footer' }, [
      el('span', {
        text:
          'Made with notes.jpg' + (storage ? '' : ' · progress isn’t saved in this browser'),
      }),
      actions,
    ]);
  }

  // ---------------------------------------------------------------- keyboard

  doc.addEventListener('keydown', function (event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    var target = event.target;
    if (isTypingTarget(target)) return;
    if (target && target.getAttribute && target.getAttribute('role') === 'tab') return;

    if (currentTab === 'flashcards' && deck.els && currentCard()) {
      var onCard = target === deck.els.card;
      var onButton =
        target && target.tagName && target.tagName.toLowerCase() === 'button' && !onCard;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        move(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        move(-1);
      } else if ((event.key === ' ' || event.key === 'Enter') && !onCard && !onButton) {
        // Space / Enter anywhere on the page flips the card (on buttons they press the button).
        event.preventDefault();
        flip();
      }
      return;
    }

    if (currentTab === 'quiz' && progress.quiz && !progress.quiz.done && quizEls) {
      var key = event.key.toLowerCase();
      var index = -1;
      if (/^[1-6]$/.test(key)) index = Number(key) - 1;
      else if (/^[a-f]$/.test(key)) index = key.charCodeAt(0) - 97;
      if (index >= 0) {
        event.preventDefault();
        answer(index);
      }
    }
  });

  // ---------------------------------------------------------------- start

  var RENDER = {
    summary: renderSummary,
    flashcards: renderFlashcards,
    quiz: renderQuiz,
    mindmap: renderMindMap,
  };

  // Render every panel up front so printing includes everything; the mind map is laid out
  // with real font metrics while hidden (SVG text still measures with visibility: hidden).
  TAB_IDS.forEach(function (id) {
    rendered[id] = true;
    RENDER[id]();
  });

  var fromHash = (window.location.hash || '').replace('#', '');
  selectTab(TAB_IDS.indexOf(fromHash) >= 0 ? fromHash : progress.tab, false);
  root.setAttribute('data-ready', 'true');
})();
