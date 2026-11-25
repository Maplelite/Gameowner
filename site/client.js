// The site's only script, inlined into every page: the theme button, the docs menu on phones,
// and search over search.json. Everything works without it except search.
(function () {
  'use strict';
  var html = document.documentElement;
  html.classList.add('js');

  // Theme: the viewer's choice, kept on this device. With none, the system's (or the host's).
  var theme = document.getElementById('theme');
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function current() {
    var set = html.getAttribute('data-theme');
    if (set === 'light' || set === 'dark') return set;
    return media && media.matches ? 'dark' : 'light';
  }
  function label() {
    theme.textContent = current() === 'dark' ? 'Light theme' : 'Dark theme';
  }
  if (theme) {
    theme.hidden = false;
    label();
    theme.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      html.setAttribute('data-theme', next);
      try {
        localStorage.setItem('kichi-theme', next);
      } catch {
        // Storage can be blocked; the choice then lasts for this page only.
      }
      label();
    });
    if (media && media.addEventListener) media.addEventListener('change', label);
  }

  // The documentation menu folds away on narrow screens.
  var toggle = document.getElementById('docs-nav-toggle');
  var nav = document.getElementById('docs-nav');
  if (toggle && nav) {
    toggle.hidden = false;
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // Search: titles, headings and text of every documentation page.
  var form = document.getElementById('search');
  var input = document.getElementById('search-q');
  var panel = document.getElementById('search-results');
  if (!form || !input || !panel) return;
  var root = form.getAttribute('data-root') || '';
  var index = null;
  var loading = null;
  var timer = 0;

  function load() {
    if (index) return Promise.resolve(index);
    if (!loading) {
      loading = fetch(root + 'search.json')
        .then(function (response) {
          if (!response.ok) throw new Error('status ' + response.status);
          return response.json();
        })
        .then(function (data) {
          index = data;
          return data;
        })
        .catch(function (error) {
          loading = null;
          throw error;
        });
    }
    return loading;
  }

  function pageHref(slug, id) {
    return root + 'docs/' + slug + '.html' + (id ? '#' + id : '');
  }

  function snippet(text, term) {
    var at = text.toLowerCase().indexOf(term);
    if (at < 0) return text.slice(0, 140);
    var start = Math.max(0, at - 60);
    var end = Math.min(text.length, at + term.length + 80);
    return (
      (start > 0 ? '\u2026' : '') + text.slice(start, end) + (end < text.length ? '\u2026' : '')
    );
  }

  function marked(text, terms) {
    var span = document.createElement('span');
    var lower = text.toLowerCase();
    var i = 0;
    while (i < text.length) {
      var best = -1;
      var length = 0;
      for (var t = 0; t < terms.length; t++) {
        var at = lower.indexOf(terms[t], i);
        if (at >= 0 && (best < 0 || at < best)) {
          best = at;
          length = terms[t].length;
        }
      }
      if (best < 0) break;
      span.appendChild(document.createTextNode(text.slice(i, best)));
      var mark = document.createElement('mark');
      mark.textContent = text.slice(best, best + length);
      span.appendChild(mark);
      i = best + length;
    }
    span.appendChild(document.createTextNode(text.slice(i)));
    return span;
  }

  function search(query) {
    var terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter(function (t) {
        return t.length > 0;
      });
    var results = [];
    index.forEach(function (page) {
      var title = page.t.toLowerCase();
      var blurb = page.b.toLowerCase();
      var text = page.x.toLowerCase();
      var score = 0;
      var heading = null;
      for (var i = 0; i < terms.length; i++) {
        var term = terms[i];
        var found = false;
        if (title.indexOf(term) >= 0) {
          score += 10;
          found = true;
        }
        for (var h = 0; h < page.h.length; h++) {
          if (page.h[h][1].toLowerCase().indexOf(term) >= 0) {
            score += 4;
            if (!heading) heading = page.h[h];
            found = true;
            break;
          }
        }
        if (blurb.indexOf(term) >= 0) {
          score += 3;
          found = true;
        }
        if (text.indexOf(term) >= 0) {
          score += 1;
          found = true;
        }
        if (!found) return;
      }
      // The words together, as typed, count most.
      if (terms.length > 1) {
        var phrase = terms.join(' ');
        if (title.indexOf(phrase) >= 0) score += 12;
        if (
          page.h.some(function (h) {
            return h[1].toLowerCase().indexOf(phrase) >= 0;
          })
        )
          score += 8;
        if (text.indexOf(phrase) >= 0) score += 6;
      }
      results.push({ page: page, score: score, heading: heading });
    });
    results.sort(function (a, b) {
      return b.score - a.score;
    });
    return { terms: terms, results: results };
  }

  function show(query) {
    panel.textContent = '';
    if (!query.trim()) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    var status = document.createElement('p');
    status.className = 'search-status';
    status.setAttribute('role', 'status');
    panel.appendChild(status);
    if (!index) {
      status.textContent = 'Loading the search index\u2026';
      load().then(
        function () {
          show(input.value);
        },
        function () {
          status.textContent =
            'Search could not load its index. Open the site from its web address to search.';
        },
      );
      return;
    }
    var found = search(query);
    if (!found.results.length) {
      status.textContent = 'No results for \u201c' + query.trim() + '\u201d.';
      return;
    }
    var shown = found.results.slice(0, 12);
    status.textContent =
      found.results.length === 1
        ? '1 page found'
        : found.results.length +
          ' pages found' +
          (found.results.length > shown.length ? ', best 12 shown' : '');
    var list = document.createElement('ol');
    shown.forEach(function (result) {
      var item = document.createElement('li');
      var link = document.createElement('a');
      link.href = pageHref(result.page.s, result.heading ? result.heading[0] : '');
      var title = document.createElement('span');
      title.className = 'r-title';
      title.appendChild(marked(result.page.t, found.terms));
      var where = document.createElement('span');
      where.className = 'r-where';
      where.appendChild(
        marked(result.page.g + (result.heading ? ' \u203a ' + result.heading[1] : ''), found.terms),
      );
      var snip = document.createElement('span');
      snip.className = 'r-snip';
      snip.appendChild(marked(snippet(result.page.x, found.terms[0]), found.terms));
      link.appendChild(title);
      link.appendChild(where);
      link.appendChild(snip);
      item.appendChild(link);
      list.appendChild(item);
    });
    panel.appendChild(list);
  }

  input.addEventListener('focus', function () {
    load().catch(function () {});
    if (input.value.trim()) show(input.value);
  });
  input.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      show(input.value);
    }, 90);
  });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    show(input.value);
    var first = panel.querySelector('a');
    if (first) first.focus();
  });
  form.addEventListener('keydown', function (event) {
    var links = Array.prototype.slice.call(panel.querySelectorAll('a'));
    var at = links.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      panel.hidden = true;
      input.focus();
    } else if (event.key === 'ArrowDown' && links.length) {
      event.preventDefault();
      links[Math.min(links.length - 1, at + 1)].focus();
    } else if (event.key === 'ArrowUp' && links.length) {
      event.preventDefault();
      if (at <= 0) input.focus();
      else links[at - 1].focus();
    }
  });
  document.addEventListener('click', function (event) {
    if (!form.contains(event.target)) panel.hidden = true;
  });
})();
