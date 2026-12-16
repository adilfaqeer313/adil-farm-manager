/* Villicus accessibility support for generated controls.
 * Adds keyboard behavior and semantics to click-only cards, gives icon-only actions
 * readable names, keeps toggle state in sync, and names generated form fields when
 * their template omitted a visible label. Explicit author-provided names win.
 */
(function () {
  'use strict';

  // Glyph -> spoken label. Checked against the button's trimmed text.
  var GLYPHS = [
    [/^[\u00D7\u2715\u2716\u2717\u2718xX]$/, 'Close'],
    [/^[\uFF0B+]$/, 'Add'],
    [/^[\u2190\u2039\u2B05<]\uFE0F?$/, 'Back'],
    [/^[\u2192\u203A\u27A1>]\uFE0F?$/, 'Next'],
    [/^(\uD83D\uDDD1\uFE0F?)$/, 'Delete'],
    [/^(\u270F\uFE0F?|\u270E|\uD83D\uDCDD)$/, 'Edit'],
    [/^[\u22EE\u22EF\u2026]$|^\u2630$/, 'More options'],
    [/^\uD83D\uDCF7$/, 'Take photo'],
    [/^\uD83D\uDD0D$/, 'Search'],
    [/^\u2699\uFE0F?$/, 'Settings'],
    [/^[\u2713\u2714]\uFE0F?$/, 'Done'],
    [/^(\uD83D\uDD04|\u21BB|\uD83D\uDD03)$/, 'Refresh'],
    [/^\uD83D\uDCE4$/, 'Share'],
    [/^\uD83D\uDCCB$/, 'Copy'],
    [/^[\u25B2\u25BC\u25B6\u25C0]\uFE0F?$/, 'Toggle']
  ];

  var SKIP_FN = /^(document|window|event|this|console|setTimeout|toast|if|return)$/;

  function words(name) {
    var s = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-]+/g, ' ').trim().toLowerCase();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  // First meaningful function name in an inline handler, e.g. onclick="deleteSettlement('x')" -> "Delete settlement"
  function fromHandler(el) {
    var code = el.getAttribute('onclick') || '';
    var re = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g, m;
    while ((m = re.exec(code))) {
      var parts = m[1].split('.');
      var last = parts[parts.length - 1];
      if (SKIP_FN.test(parts[0]) && parts.length > 1) continue;
      if (SKIP_FN.test(last)) continue;
      if (/^(getElementById|querySelector|preventDefault|stopPropagation|add|remove|toggle)$/.test(last)) continue;
      var label = words(last);
      if (label) return label;
    }
    return '';
  }

  function visibleText(el) {
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function needsLabel(el) {
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('title')) return false;
    if (el.querySelector('img[alt]:not([alt=""]), svg title')) return false;
    var raw = visibleText(el);
    var alnum = raw.replace(/[^A-Za-z0-9\u0600-\u06FF]/g, '');
    // no letters/digits at all, or a lone "x" used as a close icon
    return alnum === '' || /^[xX]$/.test(raw);
  }

  function labelFor(el) {
    var raw = visibleText(el);
    var base = '';
    for (var i = 0; i < GLYPHS.length; i++) {
      if (GLYPHS[i][0].test(raw)) { base = GLYPHS[i][1]; break; }
    }
    var fromFn = fromHandler(el);
    var hint = (el.className && typeof el.className === 'string' ? el.className : '') + ' ' + fromFn.toLowerCase();
    // "x" next to a delete/remove handler means remove, not close
    if (base === 'Close' && /remove|delete|\bdel\b/.test(hint)) return fromFn || 'Remove';
    if (base === 'Close' && /attachment-remove/.test(hint)) return 'Remove attachment';
    if (fromFn && (!base || base === 'Add' || base === 'Delete' || base === 'Edit')) {
      // handler name is more specific ("Delete settlement" beats "Delete")
      if (base && fromFn.toLowerCase().indexOf(base.toLowerCase()) !== 0) return base;
      return fromFn;
    }
    return base || fromFn;
  }

  function enhanceElement(el) {
    if (!needsLabel(el)) return;
    var label = labelFor(el);
    if (label) el.setAttribute('aria-label', label);
  }

  function nativeControl(el) {
    if (!el) return false;
    if (el.tagName === 'A') return el.hasAttribute('href');
    return /^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName);
  }

  function isModalBackdrop(el) {
    return !!(el && ((el.classList && el.classList.contains('modal-overlay')) || el.hasAttribute('data-modal-backdrop')));
  }

  function enhanceInteractive(el) {
    if (!el || !el.matches || !el.matches('[onclick]') || nativeControl(el)) return;
    // Backdrop clicks dismiss an open sheet, but the close button inside the sheet
    // is the keyboard-accessible action. A dialog backdrop is not itself a button.
    if (isModalBackdrop(el)) return;
    // Do not create an interactive parent around nested controls.
    if (el.querySelector('button,a[href],input,select,textarea,[tabindex],[role="button"]')) return;
    if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    if (/^(button|checkbox)$/.test(el.getAttribute('role')) && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    if (el.getAttribute('role') === 'checkbox' && !el.hasAttribute('aria-checked')) {
      el.setAttribute('aria-checked', el.classList.contains('active') || el.classList.contains('selected') ? 'true' : 'false');
    }
    if (el.getAttribute('role') === 'button' || el.getAttribute('role') === 'checkbox') {
      enhanceElement(el);
      syncToggleState(el);
    }
  }

  function syncToggleState(el) {
    if (!el || !el.matches || !el.matches('.fp, .section-tab, .stab, .ls-frac, .atb, .fchip') || el.getAttribute('role') === 'checkbox') return;
    var selected = el.classList.contains('active') || el.classList.contains('selected');
    el.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }

  function hasFieldName(el) {
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('title')) return true;
    if (el.labels && el.labels.length) return true;
    if (!el.id) return false;
    var labels = document.getElementsByTagName('label');
    for (var i = 0; i < labels.length; i++) if (labels[i].htmlFor === el.id) return true;
    return false;
  }

  function fieldName(el) {
    var group = el.closest && el.closest('.fg, .field-group, .form-group, .filter-group');
    var label = group && group.querySelector('label, .fl, .so-label');
    var text = label && visibleText(label);
    if (text) return text;
    if (el.getAttribute('placeholder')) return el.getAttribute('placeholder').replace(/[🔍🔎]/g, '').trim();
    if (el.id) return words(el.id);
    if (el.name) return words(el.name);
    return el.tagName === 'SELECT' ? 'Choose an option' : 'Enter a value';
  }

  function enhanceFormControl(el) {
    if (!el || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.type === 'hidden' || hasFieldName(el)) return;
    var name = fieldName(el);
    if (name) el.setAttribute('aria-label', name);
  }

  function enhance(root) {
    if (!root || root.nodeType !== 1) return;
    enhanceInteractive(root);
    enhanceFormControl(root);
    if (root.matches && root.matches('button, [role="button"]')) enhanceElement(root);
    var list = root.querySelectorAll ? root.querySelectorAll('[onclick], button, [role="button"], input, select, textarea') : [];
    for (var i = 0; i < list.length; i++) {
      enhanceInteractive(list[i]);
      enhanceFormControl(list[i]);
      syncToggleState(list[i]);
      if (list[i].matches('button, [role="button"]')) enhanceElement(list[i]);
    }
  }

  function keyboardTarget(event) {
    var el = event.target && event.target.closest ? event.target.closest('[role="button"][onclick][tabindex="0"], [role="tab"][onclick][tabindex="0"], [role="link"][onclick][tabindex="0"], [role="checkbox"][onclick][tabindex="0"]') : null;
    // A child control or inline key handler owns activation when present.
    return el && event.target === el && !el.hasAttribute('onkeydown') ? el : null;
  }

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    var el = keyboardTarget(event);
    if (!el || el.getAttribute('aria-disabled') === 'true') return;
    if (event.key === ' ' && el.getAttribute('role') === 'link') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) el.click();
    } else {
      event.preventDefault();
      el.__afmSpaceKeyDown = true;
    }
  });

  document.addEventListener('keyup', function (event) {
    if (event.key !== ' ') return;
    var el = keyboardTarget(event);
    if (!el || !el.__afmSpaceKeyDown) return;
    event.preventDefault();
    el.__afmSpaceKeyDown = false;
    if (el.getAttribute('aria-disabled') !== 'true') el.click();
  });

  // Count of buttons that still have no accessible name (used by tests).
  window.afmUnlabelledButtons = function () {
    var out = [], list = document.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < list.length; i++) if (needsLabel(list[i])) out.push(list[i]);
    return out.length;
  };

  function unkeyboardableClickControlList() {
    var out = [], list = document.querySelectorAll('[onclick]');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      enhanceInteractive(el);
      if (nativeControl(el) || isModalBackdrop(el)) continue;
      if (!['button', 'link', 'tab', 'checkbox'].includes(el.getAttribute('role')) || el.getAttribute('tabindex') !== '0') out.push(el);
    }
    return out;
  }

  window.afmUnkeyboardableClickControls = function () {
    return unkeyboardableClickControlList().length;
  };

  window.afmUnkeyboardableClickControlDetails = function () {
    return unkeyboardableClickControlList().map(function (el) {
      return { tag: el.tagName, id: el.id || '', className: typeof el.className === 'string' ? el.className : '', role: el.getAttribute('role'), tabindex: el.getAttribute('tabindex'), onclick: (el.getAttribute('onclick') || '').slice(0, 100) };
    });
  };

  window.afmUnlabelledFormControls = function () {
    var out = [], list = document.querySelectorAll('input, select, textarea');
    for (var i = 0; i < list.length; i++) {
      if (list[i].type !== 'hidden' && !hasFieldName(list[i])) out.push(list[i]);
    }
    return out.length;
  };

  var queue = [], scheduled = false;
  function flush() {
    scheduled = false;
    var nodes = queue; queue = [];
    for (var i = 0; i < nodes.length; i++) enhance(nodes[i]);
  }

  function start() {
    enhance(document.body);
    if (typeof MutationObserver === 'undefined') return;
    new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        if (mutations[i].type === 'attributes' && mutations[i].target.nodeType === 1) queue.push(mutations[i].target);
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) queue.push(added[j]);
      }
      if (queue.length && !scheduled) {
        scheduled = true;
        (window.requestAnimationFrame || setTimeout)(flush, 16);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
