(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const deepClone = value => JSON.parse(JSON.stringify(value));

  const canvas = $('#editorCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const canvasStage = $('#canvasStage');

  const DAYS = [
    { key: 'mon', name: '周一' }, { key: 'tue', name: '周二' }, { key: 'wed', name: '周三' },
    { key: 'thu', name: '周四' }, { key: 'fri', name: '周五' }, { key: 'sat', name: '周六' }, { key: 'sun', name: '周日' }
  ];

  const SLOTS = [
    { key: 'morning', name: '早播' },
    { key: 'evening', name: '晚播' }
  ];

  const TOP_ROW_DAYS = ['mon', 'tue', 'wed', 'thu'];
  const BOTTOM_ROW_DAYS = ['fri', 'sat', 'sun'];

  const DAY_BLOCKS = {
    mon: { x: 603, y: 432, w: 150, h: 160 },
    tue: { x: 813, y: 432, w: 150, h: 160 },
    wed: { x: 1023, y: 432, w: 150, h: 160 },
    thu: { x: 1234, y: 432, w: 150, h: 160 },
    fri: { x: 707, y: 742, w: 150, h: 160 },
    sat: { x: 917, y: 742, w: 150, h: 160 },
    sun: { x: 1127, y: 742, w: 150, h: 160 }
  };

  const DEFAULT_SLOT_OFFSETS = {
    morning: { y: 42, h: 42 },
    evening: { y: 116, h: 42 }
  };

  const DEFAULT_FONT_FAMILY = 'Arial, sans-serif';
  const DEFAULT_FONT_WEIGHT = '600';
  const DEFAULT_FONT_SIZE = 28;
  const DEFAULT_TEXT_COLOR = '#20223b';
  const LOCAL_PROJECT_KEY = 'lazy-pig-weekly-project';
  const DESIGN_BASE_WIDTH = 1448;
  const DESIGN_BASE_HEIGHT = 1086;

  const state = {
    mode: 'generate',
    zoom: 1,
    fitZoom: 1,
    showGuides: true,
    showTextBoxGuides: true,
    snapToGrid: true,
    selectedLayerId: null,
    drag: null,
    templateId: null,
    templateName: '',
    templateDataUrl: null,
    templateImage: null,
    hasTemplate: false,
    layers: [],
    schedule: createDefaultSchedule(),
    textTemplate: '{内容}\n{时间}',
    history: [],
    historyIndex: -1
  };

  function createEmptySlotEntry(overrides = {}) {
    return {
      content: '',
      time: '',
      showTime: true,
      ...overrides
    };
  }

  function createDefaultSchedule() {
    const schedule = {};
    for (const day of DAYS) {
      schedule[day.key] = {
        morning: createEmptySlotEntry({ time: '', showTime: false }),
        evening: createEmptySlotEntry({ time: '', showTime: false })
      };
    }
    return schedule;
  }

  function ensureDaySchedule(dayKey) {
    state.schedule[dayKey] ||= {};
    for (const slot of SLOTS) {
      const defaults = { time: '', showTime: false };
      state.schedule[dayKey][slot.key] = createEmptySlotEntry({ ...defaults, ...(state.schedule[dayKey][slot.key] || {}) });
    }
    return state.schedule[dayKey];
  }

  function scheduleEntry(dayKey, slotKey) {
    ensureDaySchedule(dayKey);
    return state.schedule[dayKey][slotKey];
  }

  function getDefaultSlotRect(dayKey, slotKey) {
    const base = DAY_BLOCKS[dayKey];
    const offset = DEFAULT_SLOT_OFFSETS[slotKey];
    return {
      x: base.x,
      y: base.y + offset.y,
      w: base.w,
      h: offset.h
    };
  }

  function createScheduleLayer(dayKey, slotKey, overrides = {}) {
    const day = DAYS.find(item => item.key === dayKey);
    const slot = SLOTS.find(item => item.key === slotKey);
    const rect = getDefaultSlotRect(dayKey, slotKey);
    return {
      id: `schedule-${dayKey}-${slotKey}`,
      name: `${day.name} · ${slot.name}`,
      role: 'schedule',
      dayKey,
      slotKey,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      fontSize: DEFAULT_FONT_SIZE,
      timeScale: 0.9,
      fontFamily: DEFAULT_FONT_FAMILY,
      fontWeight: DEFAULT_FONT_WEIGHT,
      color: DEFAULT_TEXT_COLOR,
      align: 'center',
      locked: true,
      visible: true,
      ...overrides
    };
  }

  function createDefaultLayers() {
    const layers = [];
    for (const day of DAYS) {
      for (const slot of SLOTS) layers.push(createScheduleLayer(day.key, slot.key));
    }
    return layers;
  }

  async function init() {
    state.layers = createDefaultLayers();
    bindUI();
    buildScheduleForm();
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    setTemplateReady(false);
    render();
    pushHistory('初始化', { force: true });
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      try {
        const resolved = new URL(url, window.location.href);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') image.crossOrigin = 'anonymous';
      } catch (_) {
        // Data URLs and local object URLs do not need a CORS mode.
      }
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('无法读取图片'));
      image.src = url;
    });
  }

  function resizeCanvasToImage(image) {
    if (!image.naturalWidth || !image.naturalHeight) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    $('#canvasStatus').textContent = `${canvas.width} × ${canvas.height} px`;
  }

  function snap(value) {
    return state.snapToGrid ? Math.round(value / 4) * 4 : Math.round(value);
  }

  function buildScheduleForm() {
    const form = $('#scheduleForm');
    form.innerHTML = '';

    for (const day of DAYS) {
      ensureDaySchedule(day.key);
      const card = document.createElement('div');
      card.className = 'day-card';
      card.innerHTML = `
        <div class="day-card-header">
          <strong>${day.name}</strong>
          <div class="day-card-actions">
            <button type="button" data-clear-day="${day.key}">清空当天</button>
          </div>
        </div>
        <div class="slot-stack">
          ${renderSlotEditor(day.key, 'morning')}
          ${renderSlotEditor(day.key, 'evening')}
        </div>`;
      form.appendChild(card);
    }

    $$('[data-schedule-field]', form).forEach(input => {
      const field = input.dataset.scheduleField;
      input.addEventListener('input', event => {
        const { day, slot } = event.target.dataset;
        const entry = scheduleEntry(day, slot);
        entry[field] = field === 'showTime' ? event.target.checked : event.target.value;
        updateRenderedScheduleText(day, slot);
        render();
        saveLocalProject();
      });
      input.addEventListener('change', () => pushHistory('编辑周表内容'));
    });

    $$('[data-slot-action]', form).forEach(button => button.addEventListener('click', () => {
      const { day, slot, slotAction } = button.dataset;
      const entry = scheduleEntry(day, slot);
      if (slotAction === 'rest') {
        entry.content = 'Zzz';
        entry.showTime = false;
      }
      if (slotAction === 'clear') {
        entry.content = '';
        entry.showTime = false;
      }
      syncScheduleForm();
      pushHistory(slotAction === 'rest' ? '设为休息' : '清空时段');
    }));

    $$('[data-clear-day]', form).forEach(button => button.addEventListener('click', () => {
      for (const slot of SLOTS) {
        const entry = scheduleEntry(button.dataset.clearDay, slot.key);
        entry.content = '';
        entry.showTime = false;
      }
      syncScheduleForm();
      pushHistory('清空当天');
    }));

    syncGlobalTimeInputsFromSchedule();
  }

  function renderSlotEditor(dayKey, slotKey) {
    const slot = SLOTS.find(item => item.key === slotKey);
    const entry = scheduleEntry(dayKey, slotKey);
    return `
      <section class="slot-editor">
        <div class="slot-editor-header">
          <strong>${slot.name}</strong>
          <div class="slot-editor-actions">
            <button type="button" data-slot-action="rest" data-day="${dayKey}" data-slot="${slotKey}">休息</button>
            <button type="button" data-slot-action="clear" data-day="${dayKey}" data-slot="${slotKey}">清空</button>
          </div>
        </div>
        <div class="slot-editor-grid">
          <label class="content-field">内容
            <input data-schedule-field="content" data-day="${dayKey}" data-slot="${slotKey}" value="${escapeHtml(entry.content)}" placeholder="例如 游戏 / 杂谈 / Zzz">
          </label>
          <label class="time-field">时间
            <input data-schedule-field="time" data-day="${dayKey}" data-slot="${slotKey}" value="${escapeHtml(entry.time)}" placeholder="例如 11:00-13:00">
          </label>
          <label class="toggle-line compact-toggle">
            <input type="checkbox" data-schedule-field="showTime" data-day="${dayKey}" data-slot="${slotKey}" ${entry.showTime ? 'checked' : ''}>
            <span>显示时间</span>
          </label>
        </div>
      </section>`;
  }

  function syncScheduleForm() {
    $$('[data-schedule-field]', $('#scheduleForm')).forEach(input => {
      const entry = scheduleEntry(input.dataset.day, input.dataset.slot);
      if (input.dataset.scheduleField === 'showTime') input.checked = Boolean(entry.showTime);
      else input.value = entry[input.dataset.scheduleField] ?? '';
    });
    syncGlobalTimeInputsFromSchedule();
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    saveLocalProject();
  }

  function syncGlobalTimeInputsFromSchedule() {
    const morningValue = scheduleEntry(DAYS[0].key, 'morning').time || '';
    const eveningValue = scheduleEntry(DAYS[0].key, 'evening').time || '';
    const morningInput = $('#globalMorningTimeValue');
    const eveningInput = $('#globalEveningTimeValue');
    if (morningInput && document.activeElement !== morningInput) morningInput.value = morningValue;
    if (eveningInput && document.activeElement !== eveningInput) eveningInput.value = eveningValue;
  }

  function bindUI() {
    $$('.mode-tab').forEach(tab => tab.addEventListener('click', () => setMode(tab.dataset.mode)));

    $('#clearScheduleBtn').addEventListener('click', () => {
      for (const day of DAYS) {
        for (const slot of SLOTS) {
          const entry = scheduleEntry(day.key, slot.key);
          entry.content = '';
          entry.showTime = false;
        }
      }
      syncScheduleForm();
      pushHistory('清空周表内容');
    });

    $('#syncMorningTimeBtn').addEventListener('click', () => syncGlobalTime('morning'));
    $('#syncEveningTimeBtn').addEventListener('click', () => syncGlobalTime('evening'));

    $('#textTemplate').addEventListener('input', event => {
      state.textTemplate = event.target.value;
      renderLayerList();
      updateInspector();
      render();
      saveLocalProject();
    });
    $('#textTemplate').addEventListener('change', () => pushHistory('修改文本模板'));
    $$('[data-text-template]').forEach(button => button.addEventListener('click', () => {
      state.textTemplate = button.dataset.textTemplate === 'content-only' ? '{内容}' : '{内容}\n{时间}';
      $('#textTemplate').value = state.textTemplate;
      renderLayerList();
      updateInspector();
      render();
      pushHistory('切换文本模板');
    }));

    $('#applyGlobalStyleBtn').addEventListener('click', applyGlobalStyle);

    $('#showGuides').addEventListener('change', event => { state.showGuides = event.target.checked; render(); });
    $('#showTextBoxGuides').addEventListener('change', event => { state.showTextBoxGuides = event.target.checked; render(); });
    $('#snapToGrid').addEventListener('change', event => { state.snapToGrid = event.target.checked; });
    $('#addTextBtn').addEventListener('click', addTextLayer);
    $('#unlockAllBtn').addEventListener('click', () => setAllLocks(false));
    $('#lockAllBtn').addEventListener('click', () => setAllLocks(true));
    $('#resetLayoutBtn').addEventListener('click', resetLayout);
    $$('[data-align]').forEach(button => button.addEventListener('click', () => autoAlign(button.dataset.align)));

    $('#pngDropZone').addEventListener('click', () => $('#pngImportInput').click());
    $('#pngDropZone').addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') $('#pngImportInput').click();
    });
    $('#pngDropZone').addEventListener('dragover', event => {
      event.preventDefault();
      event.currentTarget.classList.add('dragover');
    });
    $('#pngDropZone').addEventListener('dragleave', event => event.currentTarget.classList.remove('dragover'));
    $('#pngDropZone').addEventListener('drop', event => {
      event.preventDefault();
      event.currentTarget.classList.remove('dragover');
      const file = event.dataTransfer.files[0];
      if (file) importPng(file);
    });
    $('#pngImportInput').addEventListener('change', event => {
      const file = event.target.files[0];
      if (file) importPng(file);
      event.target.value = '';
    });
    $('#copyMetadataBtn').addEventListener('click', copyMetadata);
    $('#downloadJsonBtn').addEventListener('click', downloadMetadataJson);

    $('#templateInput').addEventListener('change', event => {
      const file = event.target.files[0];
      if (file) loadCustomTemplate(file);
      event.target.value = '';
    });
    $('#emptyUploadBtn').addEventListener('click', () => $('#templateInput').click());

    $('#exportBtn').addEventListener('click', exportPng);
    $('#exportTemplateBtn').addEventListener('click', exportTemplatePng);
    $('#exportTemplateDataBtn').addEventListener('click', exportTemplatePng);
    $('#undoBtn').addEventListener('click', undo);
    $('#redoBtn').addEventListener('click', redo);

    $('#zoomInBtn').addEventListener('click', () => setZoom(state.zoom + 0.1));
    $('#zoomOutBtn').addEventListener('click', () => setZoom(state.zoom - 0.1));
    $('#fitBtn').addEventListener('click', fitCanvas);
    window.addEventListener('resize', debounce(fitCanvas, 120));

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('dblclick', event => {
      if (state.mode !== 'layout') return;
      const point = canvasPoint(event);
      const layer = hitLayer(point.x, point.y);
      if (layer) {
        selectLayer(layer.id);
        $('#propText').focus();
      }
    });

    bindInspector();
    document.addEventListener('keydown', onKeyDown);
  }

  function bindInspector() {
    const geometryBindings = [
      ['propX', 'x', Number], ['propY', 'y', Number], ['propW', 'w', Number], ['propH', 'h', Number],
      ['propFontSize', 'fontSize', Number], ['propColor', 'color', value => value],
      ['propFontFamily', 'fontFamily', value => value], ['propFontWeight', 'fontWeight', value => value],
      ['propAlign', 'align', value => value]
    ];

    $('#propText').addEventListener('input', event => {
      const layer = selectedLayer();
      if (!layer) return;
      if (layer.role === 'schedule') scheduleEntry(layer.dayKey, layer.slotKey).content = event.target.value;
      else layer.text = event.target.value;
      if (layer.role === 'schedule') updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      render();
      renderLayerList();
      saveLocalProject();
    });
    $('#propText').addEventListener('change', () => pushHistory('修改内容'));

    $('#propTime').addEventListener('input', event => {
      const layer = selectedLayer();
      if (!layer || layer.role !== 'schedule') return;
      scheduleEntry(layer.dayKey, layer.slotKey).time = event.target.value;
      updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      render();
      renderLayerList();
      saveLocalProject();
    });
    $('#propTime').addEventListener('change', () => pushHistory('修改时间'));

    $('#propShowTime').addEventListener('change', event => {
      const layer = selectedLayer();
      if (!layer || layer.role !== 'schedule') return;
      scheduleEntry(layer.dayKey, layer.slotKey).showTime = event.target.checked;
      updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      render();
      renderLayerList();
      syncScheduleForm();
      pushHistory('切换时间显示');
    });

    for (const [id, key, convert] of geometryBindings) {
      const el = $(`#${id}`);
      el.addEventListener('input', () => {
        const layer = selectedLayer();
        if (!layer) return;
        let value = convert(el.value);
        if (['x', 'y'].includes(key)) value = snap(value);
        if (['w', 'h'].includes(key)) value = Math.max(20, snap(value));
        if (key === 'fontSize') value = clamp(value, 8, 200);
        layer[key] = value;
        constrainLayer(layer);
        render();
        renderLayerList();
        updateSelectionStatus();
        saveLocalProject();
      });
      el.addEventListener('change', () => {
        renderCoordinateEditor();
        pushHistory(`修改${key}`);
      });
    }

    $('#propLocked').addEventListener('change', event => {
      const layer = selectedLayer();
      if (!layer) return;
      layer.locked = event.target.checked;
      renderLayerList();
      renderCoordinateEditor();
      render();
      pushHistory('切换图层锁定');
    });

    $('#duplicateLayerBtn').addEventListener('click', duplicateSelectedLayer);
    $('#deleteLayerBtn').addEventListener('click', deleteSelectedLayer);
  }

  function setMode(mode) {
    state.mode = mode;
    $$('.mode-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.mode === mode));
    $$('[data-panel]').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === mode));
    if (mode !== 'layout') state.selectedLayerId = null;
    updateInspector();
    render();
  }

  function syncGlobalTime(slotKey) {
    const inputId = slotKey === 'morning' ? '#globalMorningTimeValue' : '#globalEveningTimeValue';
    const value = $(inputId).value;
    for (const day of DAYS) scheduleEntry(day.key, slotKey).time = value;
    syncScheduleForm();
    pushHistory(`同步${slotKey === 'morning' ? '早播' : '晚播'}时间`);
    toast(`${slotKey === 'morning' ? '早播' : '晚播'}时间已同步到全部日期`);
  }

  function applyGlobalStyle() {
    const fontFamily = $('#globalFontFamily').value;
    const fontWeight = $('#globalFontWeight').value;
    const fontSize = Number($('#globalFontSize').value);
    const color = $('#globalColor').value;
    state.layers.filter(layer => layer.role === 'schedule').forEach(layer => {
      layer.fontFamily = fontFamily;
      layer.fontWeight = fontWeight;
      layer.fontSize = fontSize;
      layer.color = color;
    });
    render();
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    pushHistory('应用统一样式');
    toast('周表文字样式已更新');
  }

  function addTextLayer() {
    const index = state.layers.filter(layer => layer.role === 'custom').length + 1;
    const layer = {
      id: `custom-${Date.now()}`,
      name: `自定义文本 ${index}`,
      role: 'custom',
      text: '双击编辑文字',
      x: Math.round(canvas.width / 2 - 120),
      y: Math.round(canvas.height / 2 - 30),
      w: 240,
      h: 60,
      fontSize: 32,
      fontFamily: "'Microsoft YaHei', 'Noto Sans SC', sans-serif",
      fontWeight: '600',
      color: DEFAULT_TEXT_COLOR,
      align: 'center',
      locked: false,
      visible: true
    };
    state.layers.push(layer);
    selectLayer(layer.id);
    renderLayerList();
    renderCoordinateEditor();
    render();
    pushHistory('新增文本图层');
  }

  function setAllLocks(locked) {
    state.layers.forEach(layer => { layer.locked = locked; });
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory(locked ? '锁定全部图层' : '解锁全部图层');
    toast(locked ? '所有文字框已锁定' : '所有文字框已解锁');
  }

  function resetLayout() {
    const customLayers = state.layers.filter(layer => layer.role === 'custom');
    state.layers = [...createDefaultLayers(), ...customLayers];
    state.selectedLayerId = null;
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory('恢复默认位置');
  }

  function compileScheduleLines(dayKey, slotKey) {
    const entry = scheduleEntry(dayKey, slotKey);
    const hasContent = String(entry.content || '').trim().length > 0;
    const canShowTime = hasContent && entry.showTime && String(entry.time || '').trim().length > 0;
    const template = String(state.textTemplate || '{内容}');
    const result = [];

    for (const templateLine of template.split('\n')) {
      const containsTime = templateLine.includes('{时间}');
      const containsContent = templateLine.includes('{内容}');
      if (containsTime && !canShowTime) continue;
      if (containsContent && !hasContent) continue;

      const replaced = templateLine
        .replaceAll('{内容}', hasContent ? String(entry.content) : '')
        .replaceAll('{时间}', canShowTime ? String(entry.time) : '');

      for (const line of replaced.split('\n')) {
        if (line.trim()) result.push({ text: line, kind: containsTime && !containsContent ? 'time' : 'content' });
      }
    }

    return result;
  }

  function renderedLayerText(layer) {
    if (layer.role === 'schedule') return compileScheduleLines(layer.dayKey, layer.slotKey).map(item => item.text).join(' / ');
    return layer.text || '';
  }

  function updateRenderedScheduleText(dayKey, slotKey) {
    if (!dayKey || !slotKey) return;
    const layer = state.layers.find(item => item.role === 'schedule' && item.dayKey === dayKey && item.slotKey === slotKey);
    if (layer) updateLayerListText(layer.id);

    const inputContent = $(`[data-schedule-field="content"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const inputTime = $(`[data-schedule-field="time"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const inputShow = $(`[data-schedule-field="showTime"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const entry = scheduleEntry(dayKey, slotKey);

    if (inputContent && document.activeElement !== inputContent) inputContent.value = entry.content;
    if (inputTime && document.activeElement !== inputTime) inputTime.value = entry.time;
    if (inputShow) inputShow.checked = Boolean(entry.showTime);

    syncGlobalTimeInputsFromSchedule();
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!state.hasTemplate) return;
    const base = state.templateImage;
    if (base?.complete && base.naturalWidth) ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
    for (const layer of state.layers) if (layer.visible) drawTextLayer(ctx, layer);
    if (state.mode === 'layout' && state.showGuides) drawGuides();
    if (state.mode === 'layout' && state.showTextBoxGuides) drawTextBoxGuides();
    if (state.mode === 'layout' && selectedLayer()) drawSelection(selectedLayer());
  }

  function composeCanvas(includeText) {
    if (!state.hasTemplate) throw new Error('请先加载图片模板');
    const output = document.createElement('canvas');
    output.width = canvas.width;
    output.height = canvas.height;
    const outputCtx = output.getContext('2d', { alpha: true });
    if (state.templateImage?.complete && state.templateImage.naturalWidth) {
      outputCtx.drawImage(state.templateImage, 0, 0, output.width, output.height);
    }
    if (includeText) {
      for (const layer of state.layers) if (layer.visible) drawTextLayer(outputCtx, layer);
    }
    return output;
  }

  function drawTextLayer(targetCtx, layer) {
    const lines = layer.role === 'schedule'
      ? compileScheduleLines(layer.dayKey, layer.slotKey)
      : String(layer.text ?? '').split('\n').filter(line => line.trim()).map(text => ({ text, kind: 'content' }));
    if (!lines.length) return;

    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(layer.x, layer.y, layer.w, layer.h);
    targetCtx.clip();
    targetCtx.fillStyle = layer.color;
    targetCtx.textAlign = layer.align;
    targetCtx.textBaseline = 'middle';

    const x = layer.align === 'left' ? layer.x + 4 : layer.align === 'right' ? layer.x + layer.w - 4 : layer.x + layer.w / 2;
    const yPositions = calculateLinePositions(layer, lines.length);

    lines.forEach((line, index) => {
      const scale = line.kind === 'time' ? (Number(layer.timeScale) || 0.9) : 1;
      let fontSize = layer.fontSize * scale;
      const width = measureLine(targetCtx, line.text, fontSize, layer);
      if (width > layer.w - 8) fontSize = Math.max(8, fontSize * (layer.w - 8) / width);
      targetCtx.font = `${layer.fontWeight} ${fontSize}px ${layer.fontFamily}`;
      targetCtx.fillText(line.text, x, yPositions[index]);
    });

    targetCtx.restore();
  }

  function calculateLinePositions(layer, count) {
    if (count <= 1) return [layer.y + layer.h / 2];
    const padding = Math.min(layer.h * 0.26, Math.max(12, layer.fontSize * 0.72));
    const start = layer.y + padding;
    const end = layer.y + layer.h - padding;
    if (count === 2) return [start, end];
    const step = (end - start) / (count - 1);
    return Array.from({ length: count }, (_, index) => start + step * index);
  }

  function measureLine(targetCtx, text, size, layer) {
    targetCtx.save();
    targetCtx.font = `${layer.fontWeight} ${size}px ${layer.fontFamily}`;
    const width = targetCtx.measureText(text).width;
    targetCtx.restore();
    return width;
  }

  function drawGuides() {
    ctx.save();
    ctx.strokeStyle = 'rgba(73, 82, 199, .16)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= canvas.width; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(49, 57, 170, .45)';
    ctx.setLineDash([8, 7]);
    ctx.beginPath(); ctx.moveTo(canvas.width / 2, 0); ctx.lineTo(canvas.width / 2, canvas.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, canvas.height / 2); ctx.lineTo(canvas.width, canvas.height / 2); ctx.stroke();
    ctx.restore();
  }

  function drawTextBoxGuides() {
    const selected = selectedLayer();
    ctx.save();
    ctx.lineWidth = 1;

    for (const layer of state.layers) {
      if (!layer.visible) continue;
      const isSelected = selected?.id === layer.id;
      ctx.strokeStyle = isSelected ? 'rgba(69, 73, 185, .88)' : 'rgba(77, 84, 210, .34)';
      ctx.setLineDash(layer.locked ? [5, 4] : []);
      ctx.strokeRect(layer.x, layer.y, layer.w, layer.h);

      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(layer.x, layer.y + layer.h / 2);
      ctx.lineTo(layer.x + layer.w, layer.y + layer.h / 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(layer.x + layer.w / 2, layer.y);
      ctx.lineTo(layer.x + layer.w / 2, layer.y + layer.h);
      ctx.stroke();
    }

    if (selected) {
      const centerX = selected.x + selected.w / 2;
      const centerY = selected.y + selected.h / 2;
      ctx.strokeStyle = 'rgba(49, 57, 170, .62)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([10, 7]);
      ctx.beginPath();
      ctx.moveTo(centerX, 0);
      ctx.lineTo(centerX, canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, centerY);
      ctx.lineTo(canvas.width, centerY);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#4549b9';
      ctx.beginPath();
      ctx.arc(centerX, centerY, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawSelection(layer) {
    ctx.save();
    ctx.strokeStyle = layer.locked ? '#8b91a8' : '#4d54d2';
    ctx.fillStyle = 'rgba(77, 84, 210, .08)';
    ctx.lineWidth = 2;
    ctx.setLineDash(layer.locked ? [6, 5] : []);
    ctx.fillRect(layer.x, layer.y, layer.w, layer.h);
    ctx.strokeRect(layer.x, layer.y, layer.w, layer.h);
    ctx.setLineDash([]);
    if (!layer.locked) {
      for (const handle of selectionHandles(layer)) {
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#4d54d2';
        ctx.lineWidth = 2;
        ctx.fillRect(handle.x - 5, handle.y - 5, 10, 10);
        ctx.strokeRect(handle.x - 5, handle.y - 5, 10, 10);
      }
    }
    ctx.font = '600 14px Arial';
    ctx.fillStyle = '#343aa8';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(`${Math.round(layer.x)}, ${Math.round(layer.y)} · ${Math.round(layer.w)} × ${Math.round(layer.h)}`, layer.x, Math.max(15, layer.y - 7));
    ctx.restore();
  }

  function selectionHandles(layer) {
    return [
      { name: 'nw', x: layer.x, y: layer.y }, { name: 'ne', x: layer.x + layer.w, y: layer.y },
      { name: 'sw', x: layer.x, y: layer.y + layer.h }, { name: 'se', x: layer.x + layer.w, y: layer.y + layer.h }
    ];
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * canvas.width / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height
    };
  }

  function hitLayer(x, y) {
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const layer = state.layers[i];
      if (!layer.visible) continue;
      if (x >= layer.x && x <= layer.x + layer.w && y >= layer.y && y <= layer.y + layer.h) return layer;
    }
    return null;
  }

  function hitHandle(layer, x, y) {
    const radius = 12;
    return selectionHandles(layer).find(handle => Math.abs(x - handle.x) <= radius && Math.abs(y - handle.y) <= radius) || null;
  }

  function onPointerDown(event) {
    if (!state.hasTemplate || state.mode !== 'layout') return;
    const point = canvasPoint(event);
    const current = selectedLayer();
    const handle = current && !current.locked ? hitHandle(current, point.x, point.y) : null;
    if (handle) {
      state.drag = { type: 'resize', handle: handle.name, startX: point.x, startY: point.y, initial: deepClone(current) };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    const layer = hitLayer(point.x, point.y);
    if (!layer) {
      selectLayer(null);
      return;
    }
    selectLayer(layer.id);
    if (layer.locked) return;
    state.drag = { type: 'move', startX: point.x, startY: point.y, initial: deepClone(layer) };
    canvas.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event) {
    if (!state.drag) return;
    const point = canvasPoint(event);
    const layer = selectedLayer();
    if (!layer) return;
    const dx = point.x - state.drag.startX;
    const dy = point.y - state.drag.startY;
    const initial = state.drag.initial;

    if (state.drag.type === 'move') {
      layer.x = clamp(snap(initial.x + dx), 0, canvas.width - layer.w);
      layer.y = clamp(snap(initial.y + dy), 0, canvas.height - layer.h);
    } else {
      let x = initial.x;
      let y = initial.y;
      let w = initial.w;
      let h = initial.h;
      const handle = state.drag.handle;
      if (handle.includes('e')) w = Math.max(20, snap(initial.w + dx));
      if (handle.includes('s')) h = Math.max(20, snap(initial.h + dy));
      if (handle.includes('w')) {
        x = snap(initial.x + dx);
        w = Math.max(20, snap(initial.w - dx));
        if (w === 20) x = initial.x + initial.w - 20;
      }
      if (handle.includes('n')) {
        y = snap(initial.y + dy);
        h = Math.max(20, snap(initial.h - dy));
        if (h === 20) y = initial.y + initial.h - 20;
      }
      layer.x = clamp(x, 0, canvas.width - 20);
      layer.y = clamp(y, 0, canvas.height - 20);
      layer.w = clamp(w, 20, canvas.width - layer.x);
      layer.h = clamp(h, 20, canvas.height - layer.y);
    }
    updateInspectorFields();
    updateCoordinateRow(layer);
    updateSelectionStatus();
    render();
  }

  function onPointerUp(event) {
    if (!state.drag) return;
    state.drag = null;
    try { canvas.releasePointerCapture(event.pointerId); } catch (_) {}
    renderLayerList();
    renderCoordinateEditor();
    pushHistory('移动或缩放图层');
  }

  function selectLayer(id) {
    state.selectedLayerId = id;
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
  }

  function selectedLayer() {
    return state.layers.find(layer => layer.id === state.selectedLayerId) || null;
  }

  function renderLayerList() {
    const list = $('#layerList');
    list.innerHTML = '';
    for (const layer of state.layers) {
      const item = document.createElement('div');
      item.className = `layer-item${layer.id === state.selectedLayerId ? ' active' : ''}`;
      item.dataset.layerId = layer.id;
      item.innerHTML = `
        <div class="layer-main">
          <strong>${escapeHtml(layer.name)}</strong>
          <span>${escapeHtml(renderedLayerText(layer) || '（空白）')}</span>
        </div>
        <button class="layer-lock" title="${layer.locked ? '解锁' : '锁定'}">${layer.locked ? '🔒' : '🔓'}</button>`;
      $('.layer-main', item).addEventListener('click', () => selectLayer(layer.id));
      $('.layer-lock', item).addEventListener('click', event => {
        event.stopPropagation();
        layer.locked = !layer.locked;
        renderLayerList();
        renderCoordinateEditor();
        updateInspector();
        render();
        pushHistory('切换图层锁定');
      });
      list.appendChild(item);
    }
    $('#metadataLayerCount').textContent = state.hasTemplate ? String(state.layers.length) : '—';
  }

  function updateLayerListText(id) {
    const layer = state.layers.find(item => item.id === id);
    const row = $(`.layer-item[data-layer-id="${cssEscape(id)}"]`);
    if (layer && row) $('span', row).textContent = renderedLayerText(layer) || '（空白）';
  }

  function renderCoordinateEditor() {
    const editor = $('#coordinateEditor');
    editor.innerHTML = '';
    for (const layer of state.layers) {
      const row = document.createElement('div');
      row.className = `coordinate-row${layer.locked ? ' locked' : ''}${layer.id === state.selectedLayerId ? ' active' : ''}`;
      row.dataset.coordLayerId = layer.id;
      row.innerHTML = `
        <button type="button" class="coord-layer-name" title="${escapeHtml(layer.name)}">${escapeHtml(layer.name)}</button>
        ${coordinateInput(layer, 'x')}
        ${coordinateInput(layer, 'y')}
        ${coordinateInput(layer, 'w')}
        ${coordinateInput(layer, 'h')}`;
      $('.coord-layer-name', row).addEventListener('click', () => selectLayer(layer.id));
      $$('[data-coordinate]', row).forEach(input => {
        input.addEventListener('input', event => {
          if (layer.locked) return;
          const key = event.target.dataset.coordinate;
          let value = Number(event.target.value);
          if (!Number.isFinite(value)) return;
          value = snap(value);
          if (key === 'w' || key === 'h') value = Math.max(20, value);
          layer[key] = value;
          constrainLayer(layer);
          updateCoordinateRow(layer);
          if (layer.id === state.selectedLayerId) updateInspectorFields();
          updateSelectionStatus();
          render();
          saveLocalProject();
        });
        input.addEventListener('change', () => pushHistory('直接编辑坐标'));
      });
      editor.appendChild(row);
    }
  }

  function coordinateInput(layer, key) {
    return `<input type="number" step="1" data-coordinate="${key}" value="${Math.round(layer[key])}" ${layer.locked ? 'disabled' : ''} aria-label="${escapeHtml(layer.name)} ${key.toUpperCase()}">`;
  }

  function updateCoordinateRow(layer) {
    const row = $(`.coordinate-row[data-coord-layer-id="${cssEscape(layer.id)}"]`);
    if (!row) return;
    ['x', 'y', 'w', 'h'].forEach(key => {
      const input = $(`[data-coordinate="${key}"]`, row);
      if (input && document.activeElement !== input) input.value = Math.round(layer[key]);
    });
  }

  function constrainLayer(layer) {
    layer.w = clamp(Number(layer.w) || 20, 20, canvas.width);
    layer.h = clamp(Number(layer.h) || 20, 20, canvas.height);
    layer.x = clamp(Number(layer.x) || 0, 0, canvas.width - layer.w);
    layer.y = clamp(Number(layer.y) || 0, 0, canvas.height - layer.h);
  }

  function getAlignmentTargets() {
    const scope = $('#alignScope').value;
    let targets = state.layers.filter(layer => !layer.locked && layer.visible);

    if (scope === 'schedule-top-morning') targets = targets.filter(layer => layer.role === 'schedule' && TOP_ROW_DAYS.includes(layer.dayKey) && layer.slotKey === 'morning');
    if (scope === 'schedule-top-evening') targets = targets.filter(layer => layer.role === 'schedule' && TOP_ROW_DAYS.includes(layer.dayKey) && layer.slotKey === 'evening');
    if (scope === 'schedule-bottom-morning') targets = targets.filter(layer => layer.role === 'schedule' && BOTTOM_ROW_DAYS.includes(layer.dayKey) && layer.slotKey === 'morning');
    if (scope === 'schedule-bottom-evening') targets = targets.filter(layer => layer.role === 'schedule' && BOTTOM_ROW_DAYS.includes(layer.dayKey) && layer.slotKey === 'evening');
    if (scope === 'schedule-all') targets = targets.filter(layer => layer.role === 'schedule');

    return targets;
  }

  function autoAlign(action) {
    const layers = getAlignmentTargets();
    if (layers.length < 2) {
      toast('当前范围至少需要两个已解锁的文字框', true);
      return;
    }
    if ((action === 'distribute-x' || action === 'distribute-y') && layers.length < 3) {
      toast('分散排列至少需要三个已解锁的文字框', true);
      return;
    }

    if (action === 'left') {
      const target = Math.min(...layers.map(layer => layer.x));
      layers.forEach(layer => { layer.x = target; });
    } else if (action === 'right') {
      const target = Math.max(...layers.map(layer => layer.x + layer.w));
      layers.forEach(layer => { layer.x = target - layer.w; });
    } else if (action === 'top') {
      const target = Math.min(...layers.map(layer => layer.y));
      layers.forEach(layer => { layer.y = target; });
    } else if (action === 'bottom') {
      const target = Math.max(...layers.map(layer => layer.y + layer.h));
      layers.forEach(layer => { layer.y = target - layer.h; });
    } else if (action === 'distribute-x') {
      distributeBetweenEndpoints(layers, 'x', 'w');
    } else if (action === 'distribute-y') {
      distributeBetweenEndpoints(layers, 'y', 'h');
    }

    layers.forEach(constrainLayer);
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory('自动对齐图层');
    toast('自动对齐已完成');
  }

  function distributeBetweenEndpoints(layers, positionKey, sizeKey) {
    const sorted = [...layers].sort((a, b) => a[positionKey] - b[positionKey]);
    const start = sorted[0][positionKey];
    const end = sorted[sorted.length - 1][positionKey] + sorted[sorted.length - 1][sizeKey];
    const totalSize = sorted.reduce((sum, layer) => sum + layer[sizeKey], 0);
    const gap = (end - start - totalSize) / (sorted.length - 1);
    let cursor = start;
    sorted.forEach((layer, index) => {
      if (index === 0) {
        cursor = layer[positionKey] + layer[sizeKey] + gap;
        return;
      }
      if (index === sorted.length - 1) return;
      layer[positionKey] = snap(cursor);
      cursor = layer[positionKey] + layer[sizeKey] + gap;
    });
  }

  function updateInspector() {
    const layer = selectedLayer();
    const available = state.hasTemplate && state.mode === 'layout' && layer;
    $('#emptyInspector').classList.toggle('hidden', Boolean(available));
    $('#inspectorForm').classList.toggle('hidden', !available);
    $('#inspectorHint').textContent = available ? layer.name : (state.hasTemplate ? '先选择一个文字框' : '加载模板后选择文字框');
    if (available) updateInspectorFields();
    updateSelectionStatus();
  }

  function updateInspectorFields() {
    const layer = selectedLayer();
    if (!layer) return;
    const scheduleLayer = layer.role === 'schedule';
    if ($('#propTextLabel').firstChild) $('#propTextLabel').firstChild.textContent = scheduleLayer ? '内容\n              ' : '文字\n              ';
    $('#propText').value = scheduleLayer ? scheduleEntry(layer.dayKey, layer.slotKey).content : (layer.text || '');
    $('#scheduleInspectorFields').classList.toggle('hidden', !scheduleLayer);
    if (scheduleLayer) {
      const entry = scheduleEntry(layer.dayKey, layer.slotKey);
      $('#scheduleInspectorTitle').textContent = `${DAYS.find(day => day.key === layer.dayKey)?.name || ''} · ${SLOTS.find(slot => slot.key === layer.slotKey)?.name || ''}`;
      $('#propTime').value = entry.time;
      $('#propShowTime').checked = Boolean(entry.showTime);
    }
    $('#propX').value = Math.round(layer.x);
    $('#propY').value = Math.round(layer.y);
    $('#propW').value = Math.round(layer.w);
    $('#propH').value = Math.round(layer.h);
    $('#propFontSize').value = layer.fontSize;
    $('#propColor').value = layer.color;
    $('#propFontFamily').value = layer.fontFamily;
    $('#propFontWeight').value = layer.fontWeight;
    $('#propAlign').value = layer.align;
    $('#propLocked').checked = layer.locked;
    $('#duplicateLayerBtn').disabled = scheduleLayer;
    $('#deleteLayerBtn').disabled = scheduleLayer;
  }

  function updateSelectionStatus() {
    const layer = selectedLayer();
    $('#selectionStatus').textContent = layer
      ? `${layer.name} · x ${Math.round(layer.x)} / y ${Math.round(layer.y)} / ${Math.round(layer.w)} × ${Math.round(layer.h)}`
      : '未选择文字框';
  }

  function duplicateSelectedLayer() {
    const layer = selectedLayer();
    if (!layer || layer.role === 'schedule') return;
    const copy = {
      ...deepClone(layer),
      id: `custom-${Date.now()}`,
      name: `${layer.name} 副本`,
      x: layer.x + 16,
      y: layer.y + 16,
      locked: false
    };
    state.layers.push(copy);
    selectLayer(copy.id);
    renderLayerList();
    renderCoordinateEditor();
    render();
    pushHistory('复制图层');
  }

  function deleteSelectedLayer() {
    const layer = selectedLayer();
    if (!layer || layer.role === 'schedule') return;
    state.layers = state.layers.filter(item => item.id !== layer.id);
    state.selectedLayerId = null;
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory('删除图层');
  }

  function fitCanvas() {
    if (!state.hasTemplate || !canvasStage.clientWidth || !canvas.width) return;
    const availableW = canvasStage.clientWidth - 56;
    const availableH = canvasStage.clientHeight - 56;
    state.fitZoom = clamp(Math.min(availableW / canvas.width, availableH / canvas.height), 0.1, 2);
    state.zoom = state.fitZoom;
    applyZoom();
  }

  function setZoom(value) {
    state.zoom = clamp(value, 0.1, 3);
    applyZoom();
  }

  function applyZoom() {
    canvas.style.width = `${canvas.width * state.zoom}px`;
    canvas.style.height = `${canvas.height * state.zoom}px`;
    $('#zoomLabel').textContent = Math.abs(state.zoom - state.fitZoom) < 0.01 ? '适应' : `${Math.round(state.zoom * 100)}%`;
  }

  async function exportPng() {
    try {
      const outputCanvas = composeCanvas(true);
      const blob = await canvasToBlob(outputCanvas, 'image/png');
      downloadBlob(blob, `lazy-pig-weekly-${dateStamp()}.png`);
      toast('成品 PNG 已导出');
    } catch (error) {
      toast(`导出失败：${error.message}`, true);
    }
  }

  async function exportTemplatePng() {
    try {
      const outputCanvas = composeCanvas(true);
      const blob = await canvasToBlob(outputCanvas, 'image/png');
      const metadata = buildMetadata({ includeSource: true });
      const output = await embedITXtChunk(blob, 'spa-layout', JSON.stringify(metadata));
      downloadBlob(output, `lazy-pig-weekly-editable-${dateStamp()}.png`);
      toast('可编辑模板已导出，当前文字和设置已一起保存');
    } catch (error) {
      toast(`模板导出失败：${error.message}`, true);
    }
  }

  function buildMetadata(options = {}) {
    const schedule = deepClone(state.schedule);
    const metadata = {
      format: 'spa-layout',
      version: 3,
      createdAt: new Date().toISOString(),
      canvas: { width: canvas.width, height: canvas.height },
      template: { id: state.templateId || 'custom', name: state.templateName || '' },
      settings: {
        textTemplate: state.textTemplate,
        showGuides: state.showGuides,
        showTextBoxGuides: state.showTextBoxGuides,
        snapToGrid: state.snapToGrid
      },
      schedule,
      layers: deepClone(state.layers)
    };
    if (options.includeSource && state.templateDataUrl) {
      metadata.template.sourceDataUrl = state.templateDataUrl;
    }
    return metadata;
  }

  async function importPng(file) {
    if (file.type && file.type !== 'image/png') {
      toast('请选择 PNG 文件', true);
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const text = extractITXtChunk(buffer, 'spa-layout');
      if (!text) {
        $('#metadataStatus').textContent = '这个文件不能继续编辑';
        toast('这是普通成品图，不能恢复编辑内容', true);
        return;
      }
      const rawMetadata = JSON.parse(text);
      const metadata = normalizeMetadata(rawMetadata);
      state.layers = metadata.layers;
      state.schedule = metadata.schedule;
      state.textTemplate = metadata.settings.textTemplate;
      applyEditorSettings(metadata.settings);
      $('#textTemplate').value = state.textTemplate;
      $('#metadataStatus').textContent = '已导入，可以继续编辑';

      if (metadata.template?.sourceDataUrl) {
        await setTemplateFromDataUrl(metadata.template.sourceDataUrl, 'custom', { scaleLayers: false, name: metadata.template.name || file.name });
      } else {
        const dataUrl = await fileToDataUrl(file);
        await setTemplateFromDataUrl(dataUrl, 'custom', { scaleLayers: false, name: metadata.template?.name || file.name });
      }

      buildScheduleForm();
      renderLayerList();
      renderCoordinateEditor();
      state.selectedLayerId = null;
      updateInspector();
      setMode('generate');
      fitCanvas();
      render();
      pushHistory('导入模板 PNG');
      toast(`已恢复 ${state.layers.length} 个文字框`);
    } catch (error) {
      console.error(error);
      $('#metadataStatus').textContent = '导入失败';
      toast(`导入失败：${error.message}`, true);
    }
  }

  function applyEditorSettings(settings = {}) {
    state.showGuides = settings.showGuides !== false;
    state.showTextBoxGuides = settings.showTextBoxGuides !== false;
    state.snapToGrid = settings.snapToGrid !== false;
    const showGuidesInput = $('#showGuides');
    const showTextBoxGuidesInput = $('#showTextBoxGuides');
    const snapToGridInput = $('#snapToGrid');
    if (showGuidesInput) showGuidesInput.checked = state.showGuides;
    if (showTextBoxGuidesInput) showTextBoxGuidesInput.checked = state.showTextBoxGuides;
    if (snapToGridInput) snapToGridInput.checked = state.snapToGrid;
  }

  function normalizeMetadata(raw) {
    if (!raw || raw.format !== 'spa-layout' || !Array.isArray(raw.layers)) {
      throw new Error('这个文件无法识别');
    }
    const version = Number(raw.version) || 1;
    if (version >= 3) return normalizeV3Metadata(raw);
    if (version === 2) return migrateV2Metadata(raw);
    return migrateV1Metadata(raw);
  }

  function normalizeV3Metadata(raw) {
    const metadata = deepClone(raw);
    metadata.version = 3;
    metadata.settings ||= {};
    metadata.settings.textTemplate = String(metadata.settings.textTemplate || '{内容}\n{时间}');
    metadata.settings.showGuides = metadata.settings.showGuides !== false;
    metadata.settings.showTextBoxGuides = metadata.settings.showTextBoxGuides !== false;
    metadata.settings.snapToGrid = metadata.settings.snapToGrid !== false;
    metadata.schedule = normalizeScheduleStructure(metadata.schedule);
    metadata.layers = metadata.layers.map(normalizeLayer).filter(Boolean);
    ensureScheduleLayers(metadata.layers);
    orderLayers(metadata.layers);
    return metadata;
  }

  function normalizeScheduleStructure(rawSchedule) {
    const base = createDefaultSchedule();
    if (!rawSchedule || typeof rawSchedule !== 'object') return base;

    for (const day of DAYS) {
      const dayRaw = rawSchedule[day.key] || {};
      for (const slot of SLOTS) {
        const defaults = { time: '', showTime: false };
        const source = dayRaw[slot.key] || {};
        base[day.key][slot.key] = createEmptySlotEntry({
          ...defaults,
          content: String(source.content ?? ''),
          time: String(source.time ?? defaults.time),
          showTime: source.showTime !== false
        });
      }
    }
    return base;
  }

  function migrateV2Metadata(raw) {
    const oldLayers = deepClone(raw.layers).map(normalizeLayer).filter(Boolean);
    const migratedLayers = [];
    const schedule = createDefaultSchedule();

    for (const day of DAYS) {
      const oldLayer = oldLayers.find(layer => layer.role === 'schedule' && layer.dayKey === day.key);
      const oldEntry = raw.schedule?.[day.key] || {};
      schedule[day.key].morning = createEmptySlotEntry({ content: String(oldEntry.content ?? ''), time: '11:00-13:00', showTime: false });
      schedule[day.key].evening = createEmptySlotEntry({ content: String(oldEntry.time ?? ''), time: '19:00-22:00', showTime: false });
      migratedLayers.push(...migrateCombinedLayerToSlotLayers(day.key, oldLayer));
    }

    migratedLayers.push(...oldLayers.filter(layer => layer.role !== 'schedule'));

    return normalizeV3Metadata({
      format: 'spa-layout',
      version: 3,
      createdAt: raw.createdAt,
      canvas: raw.canvas,
      template: raw.template || { id: 'weekly-blue' },
      settings: { textTemplate: raw.settings?.textTemplate || '{内容}\n{时间}' },
      schedule,
      layers: migratedLayers
    });
  }

  function migrateCombinedLayerToSlotLayers(dayKey, oldLayer) {
    const baseMorning = getDefaultSlotRect(dayKey, 'morning');
    const baseEvening = getDefaultSlotRect(dayKey, 'evening');
    const style = oldLayer || {};

    const topY = Number.isFinite(style.y) ? style.y + 8 : baseMorning.y;
    const bottomY = Number.isFinite(style.y) ? style.y + Math.round((style.h || 150) * 0.63) : baseEvening.y;
    const width = Number.isFinite(style.w) ? style.w : baseMorning.w;
    const height = Math.max(28, Math.round((style.h || 140) * 0.26));

    return [
      createScheduleLayer(dayKey, 'morning', {
        x: Number.isFinite(style.x) ? style.x : baseMorning.x,
        y: topY,
        w: width,
        h: height,
        fontSize: Number(style.fontSize) || DEFAULT_FONT_SIZE,
        timeScale: Number(style.timeScale) || 0.9,
        fontFamily: style.fontFamily || DEFAULT_FONT_FAMILY,
        fontWeight: style.fontWeight || DEFAULT_FONT_WEIGHT,
        color: style.color || DEFAULT_TEXT_COLOR,
        align: style.align || 'center',
        locked: style.locked !== false,
        visible: style.visible !== false
      }),
      createScheduleLayer(dayKey, 'evening', {
        x: Number.isFinite(style.x) ? style.x : baseEvening.x,
        y: bottomY,
        w: width,
        h: height,
        fontSize: Number(style.fontSize) || DEFAULT_FONT_SIZE,
        timeScale: Number(style.timeScale) || 0.9,
        fontFamily: style.fontFamily || DEFAULT_FONT_FAMILY,
        fontWeight: style.fontWeight || DEFAULT_FONT_WEIGHT,
        color: style.color || DEFAULT_TEXT_COLOR,
        align: style.align || 'center',
        locked: style.locked !== false,
        visible: style.visible !== false
      })
    ];
  }

  function migrateV1Metadata(raw) {
    const oldLayers = deepClone(raw.layers).map(normalizeLayer).filter(Boolean);
    const schedule = createDefaultSchedule();
    const layers = [];

    for (const day of DAYS) {
      const top = oldLayers.find(layer => layer.role === 'schedule' && layer.dayKey === day.key && (layer.slotKey === 'morning' || Number(layer.slot) === 0));
      const bottom = oldLayers.find(layer => layer.role === 'schedule' && layer.dayKey === day.key && (layer.slotKey === 'evening' || Number(layer.slot) === 1));

      schedule[day.key].morning = createEmptySlotEntry({ content: String(top?.text ?? ''), time: '11:00-13:00', showTime: false });
      schedule[day.key].evening = createEmptySlotEntry({ content: String(bottom?.text ?? ''), time: '19:00-22:00', showTime: false });

      layers.push(createScheduleLayer(day.key, 'morning', {
        x: top?.x ?? getDefaultSlotRect(day.key, 'morning').x,
        y: top?.y ?? getDefaultSlotRect(day.key, 'morning').y,
        w: top?.w ?? getDefaultSlotRect(day.key, 'morning').w,
        h: top?.h ?? getDefaultSlotRect(day.key, 'morning').h,
        fontSize: top?.fontSize || DEFAULT_FONT_SIZE,
        timeScale: top?.timeScale || 0.9,
        fontFamily: top?.fontFamily || DEFAULT_FONT_FAMILY,
        fontWeight: top?.fontWeight || DEFAULT_FONT_WEIGHT,
        color: top?.color || DEFAULT_TEXT_COLOR,
        align: top?.align || 'center',
        locked: top?.locked !== false,
        visible: top?.visible !== false
      }));
      layers.push(createScheduleLayer(day.key, 'evening', {
        x: bottom?.x ?? getDefaultSlotRect(day.key, 'evening').x,
        y: bottom?.y ?? getDefaultSlotRect(day.key, 'evening').y,
        w: bottom?.w ?? getDefaultSlotRect(day.key, 'evening').w,
        h: bottom?.h ?? getDefaultSlotRect(day.key, 'evening').h,
        fontSize: bottom?.fontSize || DEFAULT_FONT_SIZE,
        timeScale: bottom?.timeScale || 0.9,
        fontFamily: bottom?.fontFamily || DEFAULT_FONT_FAMILY,
        fontWeight: bottom?.fontWeight || DEFAULT_FONT_WEIGHT,
        color: bottom?.color || DEFAULT_TEXT_COLOR,
        align: bottom?.align || 'center',
        locked: bottom?.locked !== false,
        visible: bottom?.visible !== false
      }));
    }

    layers.push(...oldLayers.filter(layer => layer.role !== 'schedule'));

    return normalizeV3Metadata({
      format: 'spa-layout',
      version: 3,
      createdAt: raw.createdAt,
      canvas: raw.canvas,
      template: raw.template || { id: 'weekly-blue' },
      settings: { textTemplate: raw.settings?.textTemplate || '{内容}\n{时间}' },
      schedule,
      layers
    });
  }

  function normalizeLayer(layer) {
    if (!layer || typeof layer.id !== 'string') return null;
    const normalized = { ...layer };
    normalized.name = String(normalized.name || normalized.id);
    normalized.role = normalized.role === 'schedule' ? 'schedule' : 'custom';
    normalized.x = Number(normalized.x) || 0;
    normalized.y = Number(normalized.y) || 0;
    normalized.w = Number(normalized.w) || 160;
    normalized.h = Number(normalized.h) || 50;
    normalized.fontSize = Number(normalized.fontSize) || DEFAULT_FONT_SIZE;
    normalized.timeScale = Number(normalized.timeScale) || 0.9;
    normalized.fontFamily ||= DEFAULT_FONT_FAMILY;
    normalized.fontWeight ||= DEFAULT_FONT_WEIGHT;
    normalized.color ||= DEFAULT_TEXT_COLOR;
    normalized.align ||= 'center';
    normalized.visible = normalized.visible !== false;
    normalized.locked = Boolean(normalized.locked);
    if (normalized.role === 'schedule') {
      normalized.dayKey = String(normalized.dayKey || 'mon');
      normalized.slotKey = normalized.slotKey === 'evening' || Number(normalized.slot) === 1 ? 'evening' : 'morning';
    }
    if (normalized.role === 'custom') normalized.text = String(normalized.text ?? '');
    return normalized;
  }

  function ensureScheduleLayers(layers) {
    for (const day of DAYS) {
      for (const slot of SLOTS) {
        if (!layers.some(layer => layer.role === 'schedule' && layer.dayKey === day.key && layer.slotKey === slot.key)) {
          layers.unshift(createScheduleLayer(day.key, slot.key));
        }
      }
    }
  }

  function orderLayers(layers) {
    const customLayers = layers.filter(layer => layer.role !== 'schedule');
    const scheduleLayers = [];
    for (const day of DAYS) {
      for (const slot of SLOTS) {
        const layer = layers.find(item => item.role === 'schedule' && item.dayKey === day.key && item.slotKey === slot.key);
        if (layer) scheduleLayers.push(layer);
      }
    }
    layers.splice(0, layers.length, ...scheduleLayers, ...customLayers);
  }

  async function loadCustomTemplate(file) {
    try {
      const dataUrl = await fileToDataUrl(file);
      await setTemplateFromDataUrl(dataUrl, 'custom', { scaleLayers: true, name: file.name });
      state.selectedLayerId = null;
      setMode('generate');
      fitCanvas();
      render();
      pushHistory('载入图片模板');
      toast('图片模板已载入');
    } catch (error) {
      toast(`模板载入失败：${error.message}`, true);
    }
  }

  function scaleLayers(fromWidth, fromHeight, toWidth, toHeight) {
    if (!fromWidth || !fromHeight || !toWidth || !toHeight) return;
    const scaleX = toWidth / fromWidth;
    const scaleY = toHeight / fromHeight;
    const fontScale = Math.sqrt(scaleX * scaleY);
    for (const layer of state.layers) {
      layer.x *= scaleX;
      layer.y *= scaleY;
      layer.w *= scaleX;
      layer.h *= scaleY;
      layer.fontSize = Math.max(8, layer.fontSize * fontScale);
    }
  }

  function setTemplateReady(ready) {
    state.hasTemplate = Boolean(ready);
    document.body.classList.toggle('no-template', !state.hasTemplate);
    $('#canvasEmptyState').classList.toggle('hidden', state.hasTemplate);
    $('#canvasWrap').classList.toggle('hidden', !state.hasTemplate);
    $$('[data-requires-template]').forEach(element => { element.disabled = !state.hasTemplate; });

    const panels = [
      $('[data-panel="generate"]'),
      $('[data-panel="layout"]')
    ].filter(Boolean);
    for (const panel of panels) {
      $$('input, textarea, select, button', panel).forEach(element => { element.disabled = !state.hasTemplate; });
    }
    $$('[data-template-empty-note]').forEach(note => note.classList.toggle('hidden', state.hasTemplate));

    $('#metadataLayerCount').textContent = state.hasTemplate ? String(state.layers.length) : '—';
    $('#canvasStatus').textContent = state.hasTemplate ? `${canvas.width} × ${canvas.height} px` : '尚未加载模板';
    $('#selectionStatus').textContent = state.hasTemplate ? '未选择文字框' : '请先加载图片模板';
    $('#templateStatusTitle').textContent = state.hasTemplate ? (state.templateName || '已加载图片') : '尚未加载图片';
    $('#templateStatusText').textContent = state.hasTemplate
      ? `${canvas.width} × ${canvas.height} px · 可随时更换图片`
      : '加载后会自动建立 7 天 × 2 个时段的文字框';
    updateHistoryButtons();
    updateInspector();
  }

  function setTemplateFromUrl(url, id = 'custom', options = {}) {
    return loadImage(url).then(image => {
      const previousWidth = state.hasTemplate ? canvas.width : DESIGN_BASE_WIDTH;
      const previousHeight = state.hasTemplate ? canvas.height : DESIGN_BASE_HEIGHT;
      state.templateImage = image;
      state.templateId = id;
      state.templateName = options.name || state.templateName || '图片模板';
      resizeCanvasToImage(image);
      if (options.scaleLayers !== false) scaleLayers(previousWidth, previousHeight, canvas.width, canvas.height);
      setTemplateReady(true);
    });
  }

  function setTemplateFromDataUrl(dataUrl, id = 'custom', options = {}) {
    return setTemplateFromUrl(dataUrl, id, options).then(() => { state.templateDataUrl = dataUrl; });
  }

  async function copyMetadata() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildMetadata({ includeSource: true }), null, 2));
      toast('当前备份已复制');
    } catch (_) {
      toast('无法复制，请改用“下载备份文件”', true);
    }
  }

  function downloadMetadataJson() {
    const blob = new Blob([JSON.stringify(buildMetadata({ includeSource: true }), null, 2)], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, `lazy-pig-weekly-backup-${dateStamp()}.json`);
  }

  function snapshotState(label) {
    return {
      label,
      layers: deepClone(state.layers),
      schedule: deepClone(state.schedule),
      textTemplate: state.textTemplate,
      templateId: state.templateId,
      templateName: state.templateName,
      templateDataUrl: state.templateDataUrl
    };
  }

  function pushHistory(label, options = {}) {
    const snapshot = snapshotState(label);
    if (!options.force && state.historyIndex >= 0) {
      const current = state.history[state.historyIndex];
      const comparableCurrent = JSON.stringify({ layers: current.layers, schedule: current.schedule, textTemplate: current.textTemplate, templateId: current.templateId, templateName: current.templateName, templateDataUrl: current.templateDataUrl });
      const comparableNext = JSON.stringify({ layers: snapshot.layers, schedule: snapshot.schedule, textTemplate: snapshot.textTemplate, templateId: snapshot.templateId, templateName: snapshot.templateName, templateDataUrl: snapshot.templateDataUrl });
      if (comparableCurrent === comparableNext) return;
    }
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(snapshot);
    if (state.history.length > 40) state.history.shift();
    state.historyIndex = state.history.length - 1;
    updateHistoryButtons();
    saveLocalProject();
  }

  function undo() {
    if (state.historyIndex <= 0) return;
    state.historyIndex--;
    restoreHistorySnapshot(state.history[state.historyIndex]);
  }

  function redo() {
    if (state.historyIndex >= state.history.length - 1) return;
    state.historyIndex++;
    restoreHistorySnapshot(state.history[state.historyIndex]);
  }

  async function restoreHistorySnapshot(snapshot) {
    state.layers = deepClone(snapshot.layers);
    state.schedule = deepClone(snapshot.schedule);
    state.textTemplate = snapshot.textTemplate;
    state.selectedLayerId = null;
    if (snapshot.templateDataUrl) {
      await setTemplateFromDataUrl(snapshot.templateDataUrl, 'custom', { scaleLayers: false, name: snapshot.templateName || state.templateName });
    } else {
      state.templateImage = null;
      state.templateId = null;
      state.templateName = '';
      state.templateDataUrl = null;
      setTemplateReady(false);
    }
    $('#textTemplate').value = state.textTemplate;
    buildScheduleForm();
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    updateHistoryButtons();
    saveLocalProject();
  }

  function updateHistoryButtons() {
    $('#undoBtn').disabled = !state.hasTemplate || state.historyIndex <= 0;
    $('#redoBtn').disabled = !state.hasTemplate || state.historyIndex >= state.history.length - 1;
  }

  function saveLocalProject() {
    try {
      const data = buildMetadata({ includeSource: true });
      localStorage.setItem(LOCAL_PROJECT_KEY, JSON.stringify(data));
    } catch (error) {
      console.warn('Local save failed', error);
    }
  }

  async function restoreLocalProject() {
    try {
      const raw = localStorage.getItem(LOCAL_PROJECT_KEY);
      if (!raw) return;
      const project = normalizeMetadata(JSON.parse(raw));
      state.layers = project.layers;
      state.schedule = project.schedule;
      state.textTemplate = project.settings.textTemplate;
      applyEditorSettings(project.settings);
      $('#textTemplate').value = state.textTemplate;
      if (project.template?.sourceDataUrl) {
        await setTemplateFromDataUrl(project.template.sourceDataUrl, 'custom', { scaleLayers: false, name: project.template.name || '已保存的模板' });
      }
    } catch (error) {
      console.warn('Local restore failed', error);
    }
  }

  function onKeyDown(event) {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? redo() : undo();
      return;
    }
    if (modifier && event.key.toLowerCase() === 's') {
      event.preventDefault();
      exportPng();
      return;
    }
    if (state.mode !== 'layout' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const layer = selectedLayer();
    if (!layer || layer.locked) return;
    const delta = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') layer.x -= delta;
    else if (event.key === 'ArrowRight') layer.x += delta;
    else if (event.key === 'ArrowUp') layer.y -= delta;
    else if (event.key === 'ArrowDown') layer.y += delta;
    else if ((event.key === 'Delete' || event.key === 'Backspace') && layer.role === 'custom') {
      deleteSelectedLayer();
      return;
    } else return;
    event.preventDefault();
    constrainLayer(layer);
    updateInspectorFields();
    updateCoordinateRow(layer);
    render();
    saveLocalProject();
  }

  function canvasToBlob(canvasElement, type) {
    return new Promise((resolve, reject) => {
      try {
        canvasElement.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成 PNG')), type);
      } catch (error) {
        if (error?.name === 'SecurityError' || /tainted|origin-clean/i.test(String(error?.message || ''))) {
          reject(new Error('当前图片无法用于导出。请重新从本地加载这张模板图片后再试。'));
          return;
        }
        reject(error);
      }
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function dateStamp() {
    const date = new Date();
    return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`;
  }

  function debounce(fn, wait) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  }

  function toast(message, isError = false) {
    const node = document.createElement('div');
    node.className = `toast${isError ? ' error' : ''}`;
    node.textContent = message;
    $('#toastContainer').appendChild(node);
    setTimeout(() => node.remove(), 3200);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
  }

  function cssEscape(value) {
    return window.CSS?.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  async function embedITXtChunk(blob, keyword, text) {
    const original = new Uint8Array(await blob.arrayBuffer());
    const signature = original.slice(0, 8);
    const chunks = [];
    let offset = 8;
    while (offset < original.length) {
      const length = readUint32(original, offset);
      const type = asciiDecode(original.slice(offset + 4, offset + 8));
      const end = offset + 12 + length;
      if (type === 'IEND') {
        chunks.push(makeITXtChunk(keyword, text));
        chunks.push(original.slice(offset, end));
        break;
      }
      chunks.push(original.slice(offset, end));
      offset = end;
    }
    return new Blob([signature, ...chunks], { type: 'image/png' });
  }

  function extractITXtChunk(arrayBuffer, expectedKeyword) {
    const bytes = new Uint8Array(arrayBuffer);
    if (asciiDecode(bytes.slice(1, 4)) !== 'PNG') throw new Error('这不是可用的 PNG 文件');
    let offset = 8;
    let found = null;
    while (offset + 12 <= bytes.length) {
      const length = readUint32(bytes, offset);
      const type = asciiDecode(bytes.slice(offset + 4, offset + 8));
      const data = bytes.slice(offset + 8, offset + 8 + length);
      if (type === 'iTXt') {
        const firstZero = data.indexOf(0);
        if (firstZero > 0) {
          const keyword = asciiDecode(data.slice(0, firstZero));
          if (keyword === expectedKeyword) {
            const compressionFlag = data[firstZero + 1];
            if (compressionFlag !== 0) throw new Error('这个模板文件暂时无法读取');
            let cursor = firstZero + 3;
            const languageEnd = data.indexOf(0, cursor);
            if (languageEnd < 0) throw new Error('模板文件内容不完整');
            cursor = languageEnd + 1;
            const translatedEnd = data.indexOf(0, cursor);
            if (translatedEnd < 0) throw new Error('模板文件内容不完整');
            cursor = translatedEnd + 1;
            found = new TextDecoder().decode(data.slice(cursor));
          }
        }
      }
      offset += 12 + length;
      if (type === 'IEND') break;
    }
    return found;
  }

  function makeITXtChunk(keyword, text) {
    const keywordBytes = new TextEncoder().encode(keyword);
    const textBytes = new TextEncoder().encode(text);
    const data = new Uint8Array(keywordBytes.length + 5 + textBytes.length);
    data.set(keywordBytes, 0);
    let pointer = keywordBytes.length;
    data[pointer++] = 0;
    data[pointer++] = 0;
    data[pointer++] = 0;
    data[pointer++] = 0;
    data[pointer++] = 0;
    data.set(textBytes, pointer);
    return makePngChunk('iTXt', data);
  }

  function makePngChunk(type, data) {
    const typeBytes = new TextEncoder().encode(type);
    const output = new Uint8Array(12 + data.length);
    writeUint32(output, 0, data.length);
    output.set(typeBytes, 4);
    output.set(data, 8);
    const crcInput = new Uint8Array(typeBytes.length + data.length);
    crcInput.set(typeBytes);
    crcInput.set(data, typeBytes.length);
    writeUint32(output, 8 + data.length, crc32(crcInput));
    return output;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let index = 0; index < 8; index++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function readUint32(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  }

  function writeUint32(bytes, offset, value) {
    bytes[offset] = value >>> 24;
    bytes[offset + 1] = value >>> 16;
    bytes[offset + 2] = value >>> 8;
    bytes[offset + 3] = value;
  }

  function asciiDecode(bytes) {
    return String.fromCharCode(...bytes);
  }

  init().catch(error => {
    console.error(error);
    toast(`初始化失败：${error.message}`, true);
  });
})();
