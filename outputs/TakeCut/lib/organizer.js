'use strict';

/**
 * Deep-clone a plain preset style object/array so caller-owned style objects
 * are never mutated directly.
 */
function cloneStyle(value, seen) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  var tracker = seen || new WeakMap();
  if (tracker.has(value)) {
    return tracker.get(value);
  }
  if (Array.isArray(value)) {
    var arrCopy = new Array(value.length);
    tracker.set(value, arrCopy);
    for (var i = 0; i < value.length; i += 1) {
      arrCopy[i] = cloneStyle(value[i], tracker);
    }
    return arrCopy;
  }
  var objCopy = {};
  tracker.set(value, objCopy);
  var keys = Object.keys(value);
  for (var k = 0; k < keys.length; k += 1) {
    var key = keys[k];
    objCopy[key] = cloneStyle(value[key], tracker);
  }
  return objCopy;
}

function normalizeName(name) {
  return typeof name === 'string' ? name.trim() : '';
}

function getSwatchColor(style) {
  if (style && typeof style === 'object') {
    var candidate = style.accent || style.color || style.box || style.stroke;
    if (typeof candidate === 'string') {
      var trimmed = candidate.trim();
      if (trimmed && !/[;{}]/.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return '#bc83ff';
}

function validatePresetName(rawName, existingPresets, options) {
  var trimmed = normalizeName(rawName);
  if (!trimmed) {
    return { ok: false, error: 'Preset name cannot be blank.' };
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: 'Preset name contains invalid control characters.' };
  }
  var lower = trimmed.toLowerCase();
  var ignoreExactName = options && typeof options.ignoreExactName === 'string'
    ? options.ignoreExactName
    : null;

  for (var i = 0; i < existingPresets.length; i += 1) {
    var preset = existingPresets[i];
    if (!preset || typeof preset.name !== 'string') {
      continue;
    }
    if (ignoreExactName !== null && preset.name === ignoreExactName) {
      continue;
    }
    if (preset.name.trim().toLowerCase() === lower) {
      return {
        ok: false,
        error: 'A preset named "' + trimmed + '" already exists.'
      };
    }
  }

  return { ok: true, name: trimmed };
}

function suggestCopyName(baseName, existingPresets) {
  var cleanBase = normalizeName(baseName) || 'Preset';
  var taken = {};
  for (var i = 0; i < existingPresets.length; i += 1) {
    if (existingPresets[i] && typeof existingPresets[i].name === 'string') {
      taken[existingPresets[i].name.trim().toLowerCase()] = true;
    }
  }
  var candidate = cleanBase + ' copy';
  if (!taken[candidate.toLowerCase()]) {
    return candidate;
  }
  var index = 2;
  while (taken[(cleanBase + ' copy ' + index).toLowerCase()]) {
    index += 1;
  }
  return cleanBase + ' copy ' + index;
}

function setVisible(el, visible, displayMode) {
  el.hidden = !visible;
  el.style.display = visible ? (displayMode || '') : 'none';
}

function applyStyles(el, styles) {
  var keys = Object.keys(styles);
  for (var i = 0; i < keys.length; i += 1) {
    el.style[keys[i]] = styles[keys[i]];
  }
}

function formatError(err) {
  if (err && typeof err.message === 'string' && err.message.trim()) {
    return err.message.trim();
  }
  return String(err || 'Operation failed.');
}

function allocateBodyId(document) {
  var n = 1;
  while (typeof document.getElementById === 'function' && document.getElementById('tc-preset-organizer-body-' + n)) {
    n += 1;
  }
  return 'tc-preset-organizer-body-' + n;
}

/**
 * Mounts a collapsible preset organizer inside `container`.
 *
 * @param {Document} document
 * @param {Element} container
 * @param {{list:Function, select:Function, save:Function, remove:Function}} api
 * @returns {Function} refresh(selectedName?)
 */
function mount(document, container, api) {
  if (!document || typeof document.createElement !== 'function') {
    throw new TypeError('mount requires a valid DOM document.');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mount requires a valid container element.');
  }
  if (
    !api ||
    typeof api.list !== 'function' ||
    typeof api.select !== 'function' ||
    typeof api.save !== 'function' ||
    typeof api.remove !== 'function'
  ) {
    throw new TypeError('mount requires api with list, select, save, and remove functions.');
  }

  var bodyId = allocateBodyId(document);

  var state = {
    open: false,
    query: '',
    presets: [],
    selectedName: null,
    activeAction: null,
    sectionError: '',
    statusMessage: ''
  };

  // Clear container cleanly using DOM node removal
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }

  var root = document.createElement('section');
  root.className = 'tc-po-root';
  root.setAttribute('aria-label', 'Manage presets');
  applyStyles(root, {
    boxSizing: 'border-box',
    width: '100%',
    maxWidth: '100%',
    minWidth: '0',
    border: '1px solid #353740',
    borderRadius: '10px',
    padding: '10px',
    margin: '8px 0 0 0',
    backgroundColor: '#222328',
    color: '#f6f6fa',
    fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: '13px',
    lineHeight: '1.4'
  });

  var toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'tc-po-toggle';
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-controls', bodyId);
  applyStyles(toggleBtn, {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    width: '100%',
    minWidth: '0',
    padding: '4px 2px',
    margin: '0',
    border: '0',
    borderRadius: '6px',
    backgroundColor: 'transparent',
    color: '#ffffff',
    font: 'inherit',
    fontSize: '14px',
    fontWeight: '600',
    textAlign: 'left',
    cursor: 'pointer'
  });

  var toggleTitle = document.createElement('span');
  toggleTitle.className = 'tc-po-toggle-title';
  toggleTitle.textContent = 'Manage presets';
  applyStyles(toggleTitle, {
    flex: '1 1 auto',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  });

  var toggleCount = document.createElement('span');
  toggleCount.className = 'tc-po-toggle-count';
  applyStyles(toggleCount, {
    flexShrink: '0',
    fontSize: '11px',
    fontWeight: '500',
    color: '#aaabb2'
  });

  var toggleChevron = document.createElement('span');
  toggleChevron.className = 'tc-po-chevron';
  toggleChevron.setAttribute('aria-hidden', 'true');
  toggleChevron.textContent = '\u25b8';
  applyStyles(toggleChevron, {
    flexShrink: '0',
    fontSize: '12px',
    color: '#bc83ff'
  });

  toggleBtn.appendChild(toggleTitle);
  toggleBtn.appendChild(toggleCount);
  toggleBtn.appendChild(toggleChevron);

  var bodyEl = document.createElement('div');
  bodyEl.id = bodyId;
  bodyEl.className = 'tc-po-body';
  applyStyles(bodyEl, {
    boxSizing: 'border-box',
    minWidth: '0',
    marginTop: '8px',
    paddingTop: '8px',
    borderTop: '1px solid #353740'
  });
  setVisible(bodyEl, false, 'block');

  var toolbar = document.createElement('div');
  toolbar.className = 'tc-po-toolbar';
  applyStyles(toolbar, {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    width: '100%',
    minWidth: '0',
    marginBottom: '8px'
  });

  var searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'tc-po-search';
  searchInput.placeholder = 'Search presets\u2026';
  searchInput.setAttribute('aria-label', 'Search presets');
  applyStyles(searchInput, {
    boxSizing: 'border-box',
    flex: '1 1 0',
    width: '100%',
    maxWidth: '100%',
    minWidth: '0',
    marginLeft: '0',
    padding: '6px 8px',
    borderRadius: '6px',
    border: '1px solid #424550',
    backgroundColor: '#191a1e',
    color: '#f7f7fa',
    font: 'inherit',
    fontSize: '12px'
  });

  var clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'tc-po-clear';
  clearBtn.textContent = 'Clear';
  clearBtn.setAttribute('aria-label', 'Clear search');
  applyStyles(clearBtn, {
    boxSizing: 'border-box',
    width: 'auto',
    flexShrink: '0',
    padding: '5px 8px',
    borderRadius: '6px',
    border: '1px solid #494b52',
    backgroundColor: '#30323a',
    color: '#dddde3',
    font: 'inherit',
    fontSize: '11px',
    fontWeight: '550',
    cursor: 'pointer'
  });
  setVisible(clearBtn, false, 'inline-flex');

  toolbar.appendChild(searchInput);
  toolbar.appendChild(clearBtn);

  var sectionErrorEl = document.createElement('div');
  sectionErrorEl.className = 'tc-po-error';
  sectionErrorEl.setAttribute('role', 'alert');
  sectionErrorEl.setAttribute('aria-live', 'assertive');
  applyStyles(sectionErrorEl, {
    boxSizing: 'border-box',
    marginBottom: '8px',
    padding: '6px 8px',
    borderRadius: '6px',
    border: '1px solid #b94a5a',
    backgroundColor: '#3a1c24',
    color: '#ffd6dc',
    fontSize: '12px',
    overflowWrap: 'anywhere'
  });
  setVisible(sectionErrorEl, false, 'block');

  var statusEl = document.createElement('div');
  statusEl.className = 'tc-po-status';
  statusEl.setAttribute('aria-live', 'polite');
  applyStyles(statusEl, {
    boxSizing: 'border-box',
    marginBottom: '6px',
    fontSize: '11px',
    color: '#aaabb2',
    overflowWrap: 'anywhere'
  });
  setVisible(statusEl, false, 'block');

  var listEl = document.createElement('ul');
  listEl.className = 'tc-po-list';
  listEl.setAttribute('aria-label', 'Presets');
  applyStyles(listEl, {
    boxSizing: 'border-box',
    listStyle: 'none',
    margin: '0',
    padding: '0',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    maxHeight: '280px',
    overflowY: 'auto',
    minWidth: '0'
  });

  var emptyEl = document.createElement('p');
  emptyEl.className = 'tc-po-empty';
  applyStyles(emptyEl, {
    boxSizing: 'border-box',
    margin: '8px 0 2px',
    fontSize: '12px',
    color: '#aaabb2',
    overflowWrap: 'anywhere'
  });
  setVisible(emptyEl, false, 'block');

  bodyEl.appendChild(toolbar);
  bodyEl.appendChild(sectionErrorEl);
  bodyEl.appendChild(statusEl);
  bodyEl.appendChild(listEl);
  bodyEl.appendChild(emptyEl);

  root.appendChild(toggleBtn);
  root.appendChild(bodyEl);
  container.appendChild(root);

  function createActionButton(label, extraClass, styles) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tc-po-btn ' + extraClass;
    btn.textContent = label;
    applyStyles(btn, {
      boxSizing: 'border-box',
      width: 'auto',
      flexShrink: '0',
      padding: '4px 8px',
      borderRadius: '5px',
      border: '1px solid #494b52',
      backgroundColor: '#30323a',
      color: '#ececf2',
      font: 'inherit',
      fontSize: '11px',
      fontWeight: '550',
      lineHeight: '1.2',
      cursor: 'pointer'
    });
    if (styles) {
      applyStyles(btn, styles);
    }
    return btn;
  }

  function loadPresetsFromApi() {
    try {
      var raw = api.list();
      state.presets = Array.isArray(raw) ? raw.slice() : [];
      return true;
    } catch (err) {
      state.presets = [];
      state.sectionError = formatError(err);
      return false;
    }
  }

  function syncSelectionFromList(explicitSelection) {
    if (explicitSelection !== undefined) {
      state.selectedName = typeof explicitSelection === 'string' ? explicitSelection : null;
      return;
    }
    var foundMarked = null;
    var stillExists = false;
    for (var i = 0; i < state.presets.length; i += 1) {
      var item = state.presets[i];
      if (!item || typeof item.name !== 'string') {
        continue;
      }
      if (item.selected === true || item.active === true) {
        foundMarked = item.name;
      }
      if (state.selectedName !== null && item.name === state.selectedName) {
        stillExists = true;
      }
    }
    if (foundMarked !== null) {
      state.selectedName = foundMarked;
    } else if (!stillExists) {
      state.selectedName = null;
    }
  }

  function findPresetByExactName(name) {
    for (var i = 0; i < state.presets.length; i += 1) {
      if (state.presets[i] && state.presets[i].name === name) {
        return state.presets[i];
      }
    }
    return null;
  }

  function getFilteredPresets() {
    var q = state.query.trim().toLowerCase();
    if (!q) {
      return state.presets;
    }
    var out = [];
    for (var i = 0; i < state.presets.length; i += 1) {
      var p = state.presets[i];
      if (p && typeof p.name === 'string' && p.name.toLowerCase().indexOf(q) !== -1) {
        out.push(p);
      }
    }
    return out;
  }

  function renderHeader() {
    toggleBtn.setAttribute('aria-expanded', state.open ? 'true' : 'false');
    toggleChevron.textContent = state.open ? '\u25be' : '\u25b8';
    var total = state.presets.length;
    toggleCount.textContent = total === 1 ? '1 preset' : total + ' presets';
    setVisible(bodyEl, state.open, 'block');
  }

  function renderMessages(filteredCount) {
    if (state.sectionError) {
      sectionErrorEl.textContent = state.sectionError;
      setVisible(sectionErrorEl, true, 'block');
    } else {
      sectionErrorEl.textContent = '';
      setVisible(sectionErrorEl, false, 'block');
    }

    if (state.query.trim()) {
      statusEl.textContent = 'Showing ' + filteredCount + ' of ' + state.presets.length;
      setVisible(statusEl, true, 'block');
    } else if (state.statusMessage) {
      statusEl.textContent = state.statusMessage;
      setVisible(statusEl, true, 'block');
    } else {
      statusEl.textContent = '';
      setVisible(statusEl, false, 'block');
    }

    setVisible(clearBtn, state.query.length > 0, 'inline-flex');
  }

  function focusRowButton(targetName, buttonClass) {
    var items = listEl.querySelectorAll('.tc-po-item');
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].getAttribute('data-preset-name') === targetName) {
        var btn = items[i].querySelector('.' + buttonClass) || items[i].querySelector('.tc-po-select');
        if (btn && typeof btn.focus === 'function') {
          btn.focus();
        }
        return;
      }
    }
    var fallback = listEl.querySelector('.tc-po-select');
    if (fallback && typeof fallback.focus === 'function') {
      fallback.focus();
    } else if (typeof searchInput.focus === 'function') {
      searchInput.focus();
    }
  }

  function handleSelectPreset(presetName) {
    state.sectionError = '';
    try {
      api.select(presetName);
      state.selectedName = presetName;
      state.statusMessage = 'Selected "' + presetName + '".';
      updateSelectionVisuals();
      renderMessages(getFilteredPresets().length);
    } catch (err) {
      state.sectionError = formatError(err);
      renderMessages(getFilteredPresets().length);
    }
  }

  function updateSelectionVisuals() {
    var selectButtons = listEl.querySelectorAll('.tc-po-select');
    for (var i = 0; i < selectButtons.length; i += 1) {
      var btn = selectButtons[i];
      var item = btn.closest ? btn.closest('.tc-po-item') : btn.parentNode;
      var name = item ? item.getAttribute('data-preset-name') : '';
      var isSelected = state.selectedName !== null && name === state.selectedName;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.style.backgroundColor = isSelected ? '#45286b' : '#191a1e';
      btn.style.borderColor = isSelected ? '#b77bf2' : '#353740';
      btn.style.color = isSelected ? '#ffffff' : '#f6f6fa';
    }
  }

  function submitDuplicate(preset, rawName, inlineErrorEl) {
    var check = validatePresetName(rawName, state.presets, null);
    if (!check.ok) {
      state.activeAction.draft = rawName;
      state.activeAction.error = check.error;
      inlineErrorEl.textContent = check.error;
      setVisible(inlineErrorEl, true, 'block');
      return;
    }

    try {
      var styleCopy = preset.style && typeof preset.style === 'object' ? cloneStyle(preset.style) : {};
      api.save(check.name, styleCopy);
    } catch (err) {
      var msg = formatError(err);
      state.activeAction.draft = rawName;
      state.activeAction.error = msg;
      inlineErrorEl.textContent = msg;
      setVisible(inlineErrorEl, true, 'block');
      return;
    }

    state.activeAction = null;
    state.sectionError = '';
    state.statusMessage = 'Created "' + check.name + '".';
    loadPresetsFromApi();
    syncSelectionFromList();
    renderList();
    renderHeader();
    focusRowButton(check.name, 'tc-po-select');
  }

  function submitRename(preset, rawName, inlineErrorEl) {
    if (!preset.custom) {
      state.activeAction = null;
      state.sectionError = 'Built-in presets cannot be renamed.';
      renderList();
      return;
    }

    var trimmed = normalizeName(rawName);
    if (trimmed === preset.name) {
      var sameName = preset.name;
      state.activeAction = null;
      renderList();
      focusRowButton(sameName, 'tc-po-rename');
      return;
    }

    var check = validatePresetName(rawName, state.presets, { ignoreExactName: preset.name });
    if (!check.ok) {
      state.activeAction.draft = rawName;
      state.activeAction.error = check.error;
      inlineErrorEl.textContent = check.error;
      setVisible(inlineErrorEl, true, 'block');
      return;
    }

    var oldName = preset.name;
    var wasSelected = state.selectedName === oldName;

    try {
      var styleCopy = preset.style && typeof preset.style === 'object' ? cloneStyle(preset.style) : {};
      api.save(check.name, styleCopy);
    } catch (err) {
      var saveMsg = formatError(err);
      state.activeAction.draft = rawName;
      state.activeAction.error = saveMsg;
      inlineErrorEl.textContent = saveMsg;
      setVisible(inlineErrorEl, true, 'block');
      return;
    }

    try {
      var afterSave = api.list();
      var oldStillExists = Array.isArray(afterSave) && afterSave.some(function (p) {
        return p && p.name === oldName && p.name !== check.name;
      });
      if (oldStillExists) {
        api.remove(oldName);
      }
    } catch (err) {
      state.activeAction = null;
      state.sectionError = formatError(err);
      loadPresetsFromApi();
      syncSelectionFromList();
      renderList();
      renderHeader();
      return;
    }

    if (wasSelected) {
      try {
        api.select(check.name);
        state.selectedName = check.name;
      } catch (err) {
        state.sectionError = formatError(err);
      }
    }

    state.activeAction = null;
    state.statusMessage = 'Renamed "' + oldName + '" to "' + check.name + '".';
    loadPresetsFromApi();
    syncSelectionFromList();
    renderList();
    renderHeader();
    focusRowButton(check.name, 'tc-po-select');
  }

  function submitDelete(preset, inlineErrorEl) {
    if (!preset.custom) {
      state.activeAction = null;
      state.sectionError = 'Built-in presets cannot be deleted.';
      renderList();
      return;
    }

    var deletedName = preset.name;
    var wasSelected = state.selectedName === deletedName;
    try {
      api.remove(deletedName);
    } catch (err) {
      var msg = formatError(err);
      state.activeAction.error = msg;
      inlineErrorEl.textContent = msg;
      setVisible(inlineErrorEl, true, 'block');
      return;
    }

    if (wasSelected) {
      state.selectedName = null;
    }
    state.activeAction = null;
    state.sectionError = '';
    state.statusMessage = 'Deleted "' + deletedName + '".';
    loadPresetsFromApi();
    syncSelectionFromList();
    renderList();
    renderHeader();

    var firstBtn = listEl.querySelector('.tc-po-select');
    if (firstBtn && typeof firstBtn.focus === 'function') {
      firstBtn.focus();
    } else if (typeof searchInput.focus === 'function') {
      searchInput.focus();
    }
  }

  function buildInlineEditor(preset) {
    var action = state.activeAction;
    if (!action || action.targetName !== preset.name) {
      return null;
    }
    if ((action.type === 'rename' || action.type === 'delete') && !preset.custom) {
      return null;
    }

    var panel = document.createElement('div');
    panel.className = 'tc-po-inline';
    applyStyles(panel, {
      boxSizing: 'border-box',
      marginTop: '6px',
      padding: '8px',
      borderRadius: '6px',
      border: '1px solid #40414a',
      backgroundColor: '#15161a'
    });

    var inlineErrorEl = document.createElement('div');
    inlineErrorEl.className = 'tc-po-inline-error';
    inlineErrorEl.setAttribute('role', 'alert');
    applyStyles(inlineErrorEl, {
      boxSizing: 'border-box',
      marginTop: '6px',
      padding: '5px 7px',
      borderRadius: '5px',
      border: '1px solid #b94a5a',
      backgroundColor: '#3a1c24',
      color: '#ffd6dc',
      fontSize: '11px',
      overflowWrap: 'anywhere'
    });
    if (action.error) {
      inlineErrorEl.textContent = action.error;
      setVisible(inlineErrorEl, true, 'block');
    } else {
      setVisible(inlineErrorEl, false, 'block');
    }

    var row = document.createElement('div');
    row.className = 'tc-po-inline-row';
    applyStyles(row, {
      boxSizing: 'border-box',
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '6px',
      minWidth: '0'
    });

    var cancelBtn = createActionButton('Cancel', 'tc-po-cancel');
    cancelBtn.addEventListener('click', function () {
      var returnClass = action.type === 'duplicate'
        ? 'tc-po-dup'
        : action.type === 'rename'
          ? 'tc-po-rename'
          : 'tc-po-del';
      state.activeAction = null;
      renderList();
      focusRowButton(preset.name, returnClass);
    });

    if (action.type === 'delete') {
      var confirmText = document.createElement('span');
      confirmText.className = 'tc-po-confirm-text';
      confirmText.textContent = 'Delete "' + preset.name + '"?';
      applyStyles(confirmText, {
        flex: '1 1 120px',
        minWidth: '0',
        fontSize: '12px',
        color: '#f6f6fa',
        overflowWrap: 'anywhere'
      });

      var confirmBtn = createActionButton('Confirm delete', 'tc-po-confirm-del', {
        backgroundColor: '#b42b3c',
        borderColor: '#d14d5e',
        color: '#ffffff'
      });
      confirmBtn.addEventListener('click', function () {
        submitDelete(preset, inlineErrorEl);
      });

      var delBtns = document.createElement('div');
      delBtns.className = 'tc-po-inline-btns';
      applyStyles(delBtns, {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '5px'
      });
      delBtns.appendChild(confirmBtn);
      delBtns.appendChild(cancelBtn);

      row.appendChild(confirmText);
      row.appendChild(delBtns);
      panel.appendChild(row);
      panel.appendChild(inlineErrorEl);

      panel.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          cancelBtn.click();
        }
      });

      return { panel: panel, focusEl: cancelBtn };
    }

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'tc-po-inline-input';
    input.value = action.draft;
    input.setAttribute(
      'aria-label',
      action.type === 'duplicate' ? 'New preset name' : 'Rename preset'
    );
    applyStyles(input, {
      boxSizing: 'border-box',
      flex: '1 1 140px',
      width: '100%',
      maxWidth: '100%',
      minWidth: '0',
      marginLeft: '0',
      padding: '5px 7px',
      borderRadius: '5px',
      border: '1px solid #494b52',
      backgroundColor: '#222328',
      color: '#ffffff',
      font: 'inherit',
      fontSize: '12px'
    });

    var saveLabel = action.type === 'duplicate' ? 'Create' : 'Save';
    var saveBtn = createActionButton(saveLabel, 'tc-po-save', {
      backgroundColor: '#7420c3',
      borderColor: '#962ae2',
      color: '#ffffff'
    });

    function runSubmit() {
      if (action.type === 'duplicate') {
        submitDuplicate(preset, input.value, inlineErrorEl);
      } else {
        submitRename(preset, input.value, inlineErrorEl);
      }
    }

    saveBtn.addEventListener('click', runSubmit);
    input.addEventListener('input', function () {
      if (state.activeAction) {
        state.activeAction.draft = input.value;
        state.activeAction.error = '';
      }
      inlineErrorEl.textContent = '';
      setVisible(inlineErrorEl, false, 'block');
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelBtn.click();
      }
    });

    var btns = document.createElement('div');
    btns.className = 'tc-po-inline-btns';
    applyStyles(btns, {
      display: 'flex',
      flexWrap: 'wrap',
      gap: '5px'
    });
    btns.appendChild(saveBtn);
    btns.appendChild(cancelBtn);

    row.appendChild(input);
    row.appendChild(btns);
    panel.appendChild(row);
    panel.appendChild(inlineErrorEl);

    return { panel: panel, focusEl: input, selectText: true };
  }

  function renderList() {
    while (listEl.firstChild) {
      listEl.removeChild(listEl.firstChild);
    }

    var filtered = getFilteredPresets();
    renderMessages(filtered.length);

    if (filtered.length === 0) {
      emptyEl.textContent = state.query.trim()
        ? 'No presets match "' + state.query.trim() + '".'
        : 'No presets available.';
      setVisible(emptyEl, true, 'block');
      return;
    }

    setVisible(emptyEl, false, 'block');
    var pendingFocus = null;

    for (var i = 0; i < filtered.length; i += 1) {
      (function (preset) {
        var isCustom = Boolean(preset.custom);
        var isSelected = state.selectedName !== null && preset.name === state.selectedName;

        var li = document.createElement('li');
        li.className = 'tc-po-item';
        li.setAttribute('data-preset-name', preset.name);
        li.setAttribute('data-custom', isCustom ? 'true' : 'false');
        applyStyles(li, {
          boxSizing: 'border-box',
          minWidth: '0',
          padding: '6px',
          borderRadius: '8px',
          border: '1px solid #32343a',
          backgroundColor: '#1c1d22'
        });

        var selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'tc-po-select';
        selectBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        applyStyles(selectBtn, {
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          width: '100%',
          minWidth: '0',
          padding: '6px 8px',
          borderRadius: '6px',
          border: '1px solid ' + (isSelected ? '#b77bf2' : '#353740'),
          backgroundColor: isSelected ? '#45286b' : '#191a1e',
          color: isSelected ? '#ffffff' : '#f6f6fa',
          font: 'inherit',
          fontSize: '12px',
          fontWeight: '550',
          textAlign: 'left',
          cursor: 'pointer'
        });

        var swatch = document.createElement('span');
        swatch.className = 'tc-po-swatch';
        swatch.setAttribute('aria-hidden', 'true');
        applyStyles(swatch, {
          width: '14px',
          height: '14px',
          flex: '0 0 14px',
          borderRadius: '4px',
          border: '1px solid rgba(255,255,255,0.28)',
          backgroundColor: getSwatchColor(preset.style)
        });

        var nameSpan = document.createElement('span');
        nameSpan.className = 'tc-po-name';
        nameSpan.textContent = preset.name;
        applyStyles(nameSpan, {
          flex: '1 1 auto',
          minWidth: '0',
          overflowWrap: 'anywhere'
        });

        var badge = document.createElement('span');
        badge.className = 'tc-po-badge';
        badge.textContent = isCustom ? 'Custom' : 'Built-in';
        applyStyles(badge, {
          flexShrink: '0',
          fontSize: '10px',
          fontWeight: '600',
          padding: '1px 6px',
          borderRadius: '999px',
          backgroundColor: isCustom ? '#3d2a58' : '#2a2c33',
          color: isCustom ? '#e0c9ff' : '#aaabb2'
        });

        selectBtn.appendChild(swatch);
        selectBtn.appendChild(nameSpan);
        selectBtn.appendChild(badge);

        selectBtn.addEventListener('click', function () {
          handleSelectPreset(preset.name);
        });

        selectBtn.addEventListener('keydown', function (e) {
          var buttons = listEl.querySelectorAll('.tc-po-select');
          var idx = -1;
          for (var j = 0; j < buttons.length; j += 1) {
            if (buttons[j] === selectBtn) {
              idx = j;
              break;
            }
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (idx >= 0 && idx + 1 < buttons.length) {
              buttons[idx + 1].focus();
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (idx > 0) {
              buttons[idx - 1].focus();
            } else if (idx === 0) {
              searchInput.focus();
            }
          } else if (e.key === 'Home') {
            e.preventDefault();
            if (buttons.length > 0) {
              buttons[0].focus();
            }
          } else if (e.key === 'End') {
            e.preventDefault();
            if (buttons.length > 0) {
              buttons[buttons.length - 1].focus();
            }
          }
        });

        var actions = document.createElement('div');
        actions.className = 'tc-po-actions';
        applyStyles(actions, {
          boxSizing: 'border-box',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4px',
          marginTop: '6px'
        });

        var dupBtn = createActionButton('Duplicate', 'tc-po-dup');
        dupBtn.setAttribute('aria-label', 'Duplicate ' + preset.name);
        dupBtn.addEventListener('click', function () {
          state.sectionError = '';
          state.activeAction = {
            type: 'duplicate',
            targetName: preset.name,
            draft: suggestCopyName(preset.name, state.presets),
            error: ''
          };
          renderList();
        });
        actions.appendChild(dupBtn);

        if (isCustom) {
          var renameBtn = createActionButton('Rename', 'tc-po-rename');
          renameBtn.setAttribute('aria-label', 'Rename ' + preset.name);
          renameBtn.addEventListener('click', function () {
            state.sectionError = '';
            state.activeAction = {
              type: 'rename',
              targetName: preset.name,
              draft: preset.name,
              error: ''
            };
            renderList();
          });
          actions.appendChild(renameBtn);

          var delBtn = createActionButton('Delete', 'tc-po-del', {
            color: '#ffb4be',
            borderColor: '#5c333b'
          });
          delBtn.setAttribute('aria-label', 'Delete ' + preset.name);
          delBtn.addEventListener('click', function () {
            state.sectionError = '';
            state.activeAction = {
              type: 'delete',
              targetName: preset.name,
              draft: '',
              error: ''
            };
            renderList();
          });
          actions.appendChild(delBtn);
        }

        li.appendChild(selectBtn);
        li.appendChild(actions);

        var inlineInfo = buildInlineEditor(preset);
        if (inlineInfo) {
          li.appendChild(inlineInfo.panel);
          pendingFocus = inlineInfo;
        }

        listEl.appendChild(li);
      }(filtered[i]));
    }

    if (pendingFocus && pendingFocus.focusEl && typeof pendingFocus.focusEl.focus === 'function') {
      pendingFocus.focusEl.focus();
      if (pendingFocus.selectText && typeof pendingFocus.focusEl.select === 'function') {
        pendingFocus.focusEl.select();
      }
    }
  }

  toggleBtn.addEventListener('click', function () {
    state.open = !state.open;
    if (state.open) {
      state.sectionError = '';
      loadPresetsFromApi();
      syncSelectionFromList();
      renderList();
    }
    renderHeader();
  });

  searchInput.addEventListener('input', function () {
    state.query = searchInput.value;
    renderList();
  });

  searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.query) {
      e.preventDefault();
      state.query = '';
      searchInput.value = '';
      renderList();
    } else if (e.key === 'ArrowDown') {
      var firstSelect = listEl.querySelector('.tc-po-select');
      if (firstSelect) {
        e.preventDefault();
        firstSelect.focus();
      }
    }
  });

  clearBtn.addEventListener('click', function () {
    state.query = '';
    searchInput.value = '';
    renderList();
    searchInput.focus();
  });

  function refresh(explicitSelectedName) {
    state.sectionError = '';
    state.statusMessage = '';
    loadPresetsFromApi();
    syncSelectionFromList(explicitSelectedName);
    if (state.activeAction) {
      var target = findPresetByExactName(state.activeAction.targetName);
      if (
        !target ||
        ((state.activeAction.type === 'rename' || state.activeAction.type === 'delete') && !target.custom)
      ) {
        state.activeAction = null;
      }
    }
    renderHeader();
    if (state.open) {
      renderList();
    }
  }

  refresh();
  return refresh;
}

module.exports = { mount: mount };
