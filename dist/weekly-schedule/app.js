(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const deepClone = value => JSON.parse(JSON.stringify(value));
  const degToRad = value => value * Math.PI / 180;
  const radToDeg = value => value * 180 / Math.PI;

  const canvas = $('#editorCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const canvasStage = $('#canvasStage');

  const PNG_DATA_KEY = 'lazy-pig-weekly';
  const DESIGN_BASE_WIDTH = 1448;
  const DESIGN_BASE_HEIGHT = 1086;
  const DEFAULT_FONT_FAMILY = 'Arial, sans-serif';
  const DEFAULT_FONT_WEIGHT = '600';
  const DEFAULT_FONT_SIZE = 28;
  const DEFAULT_TEXT_COLOR = '#20223b';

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

  const state = {
    mode: 'generate',
    zoom: 1,
    fitZoom: 1,
    showGuides: true,
    showTextBoxGuides: true,
    snapToGrid: true,
    selectedLayerId: null,
    drag: null,
    templateName: '',
    templateDataUrl: null,
    templateImage: null,
    hasTemplate: false,
    layers: [],
    schedule: createDefaultSchedule(),
    textTemplate: '{内容}\n{时间}',
    history: [],
    historyIndex: -1,
    imageCache: new Map(),
    stageDragDepth: 0
  };

  function createEmptySlotEntry(overrides = {}) {
    return { content: '', time: '', showTime: false, ...overrides };
  }

  function createDefaultSchedule() {
    const schedule = {};
    for (const day of DAYS) {
      schedule[day.key] = {
        morning: createEmptySlotEntry(),
        evening: createEmptySlotEntry()
      };
    }
    return schedule;
  }

  function ensureDaySchedule(dayKey) {
    state.schedule[dayKey] ||= {};
    for (const slot of SLOTS) {
      state.schedule[dayKey][slot.key] = createEmptySlotEntry(state.schedule[dayKey][slot.key] || {});
    }
    return state.schedule[dayKey];
  }

  function scheduleEntry(dayKey, slotKey) {
    ensureDaySchedule(dayKey);
    return state.schedule[dayKey][slotKey];
  }

  function getDefaultSlotRect(dayKey, slotKey, width = DESIGN_BASE_WIDTH, height = DESIGN_BASE_HEIGHT) {
    const base = DAY_BLOCKS[dayKey];
    const offset = DEFAULT_SLOT_OFFSETS[slotKey];
    const scaleX = width / DESIGN_BASE_WIDTH;
    const scaleY = height / DESIGN_BASE_HEIGHT;
    return {
      x: base.x * scaleX,
      y: (base.y + offset.y) * scaleY,
      w: base.w * scaleX,
      h: offset.h * scaleY
    };
  }

  function createScheduleLayer(dayKey, slotKey, overrides = {}, width = DESIGN_BASE_WIDTH, height = DESIGN_BASE_HEIGHT) {
    const day = DAYS.find(item => item.key === dayKey);
    const slot = SLOTS.find(item => item.key === slotKey);
    const rect = getDefaultSlotRect(dayKey, slotKey, width, height);
    const fontScale = Math.sqrt((width / DESIGN_BASE_WIDTH) * (height / DESIGN_BASE_HEIGHT));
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
      rotation: 0,
      fontSize: Math.max(8, DEFAULT_FONT_SIZE * fontScale),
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

  function createDefaultLayers(width = DESIGN_BASE_WIDTH, height = DESIGN_BASE_HEIGHT) {
    const layers = [];
    for (const day of DAYS) {
      for (const slot of SLOTS) layers.push(createScheduleLayer(day.key, slot.key, {}, width, height));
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
    resetHistory();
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
    });
    $('#textTemplate').addEventListener('change', () => pushHistory('修改排列方式'));

    $$('[data-text-template]').forEach(button => button.addEventListener('click', () => {
      state.textTemplate = button.dataset.textTemplate === 'content-only' ? '{内容}' : '{内容}\n{时间}';
      $('#textTemplate').value = state.textTemplate;
      renderLayerList();
      updateInspector();
      render();
      pushHistory('切换排列方式');
    }));

    $('#applyGlobalStyleBtn').addEventListener('click', applyGlobalStyle);

    $('#showGuides').addEventListener('change', event => {
      state.showGuides = event.target.checked;
      render();
      pushHistory('切换画布网格');
    });
    $('#showTextBoxGuides').addEventListener('change', event => {
      state.showTextBoxGuides = event.target.checked;
      render();
      pushHistory('切换元素辅助线');
    });
    $('#snapToGrid').addEventListener('change', event => {
      state.snapToGrid = event.target.checked;
      pushHistory('切换网格吸附');
    });

    $('#addTextBtn').addEventListener('click', addTextLayer);
    $('#addImageBtn').addEventListener('click', () => $('#imageElementInput').click());
    $('#imageElementInput').addEventListener('change', async event => {
      const file = event.target.files[0];
      if (file) await addImageElementFromFile(file, null);
      event.target.value = '';
    });

    $('#unlockAllBtn').addEventListener('click', () => setAllLocks(false));
    $('#lockAllBtn').addEventListener('click', () => setAllLocks(true));
    $('#resetLayoutBtn').addEventListener('click', resetLayout);
    $$('[data-align]').forEach(button => button.addEventListener('click', () => autoAlign(button.dataset.align)));

    $('#templateInput').addEventListener('change', async event => {
      const file = event.target.files[0];
      if (file) await loadTemplateFile(file, { replace: state.hasTemplate });
      event.target.value = '';
    });
    $('#emptyUploadBtn').addEventListener('click', () => $('#templateInput').click());

    $('#saveTemplateBtn').addEventListener('click', saveTemplatePng);
    $('#exportBtn').addEventListener('click', event => {
      if (event.shiftKey) exportJson();
      else exportPng();
    });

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
      if (layer && layer.role !== 'image') {
        selectLayer(layer.id);
        $('#propText').focus();
      }
    });

    bindStageDrop();
    bindInspector();
    document.addEventListener('keydown', onKeyDown);
  }

  function bindStageDrop() {
    canvasStage.addEventListener('dragenter', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      state.stageDragDepth += 1;
      canvasStage.classList.add('dragover');
    });
    canvasStage.addEventListener('dragover', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
    canvasStage.addEventListener('dragleave', event => {
      if (!hasFiles(event)) return;
      state.stageDragDepth = Math.max(0, state.stageDragDepth - 1);
      if (state.stageDragDepth === 0) canvasStage.classList.remove('dragover');
    });
    canvasStage.addEventListener('drop', async event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      state.stageDragDepth = 0;
      canvasStage.classList.remove('dragover');
      const files = [...event.dataTransfer.files];
      if (!files.length) return;
      const file = files[0];
      const point = state.hasTemplate ? canvasPointFromClient(event.clientX, event.clientY) : null;
      await handleIncomingFile(file, point);
    });
  }

  function hasFiles(event) {
    return [...(event.dataTransfer?.types || [])].includes('Files');
  }

  async function handleIncomingFile(file, point) {
    if (!isImageFile(file)) {
      toast('请拖入图片文件', true);
      return;
    }
    if (!state.hasTemplate) await loadTemplateFile(file, { replace: false });
    else await addImageElementFromFile(file, point);
  }

  function bindInspector() {
    const commonBindings = [
      ['propX', 'x'], ['propY', 'y'], ['propW', 'w'], ['propH', 'h']
    ];

    $('#propText').addEventListener('input', event => {
      const layer = selectedLayer();
      if (!layer || layer.role === 'image') return;
      if (layer.role === 'schedule') scheduleEntry(layer.dayKey, layer.slotKey).content = event.target.value;
      else layer.text = event.target.value;
      updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      render();
      renderLayerList();
    });
    $('#propText').addEventListener('change', () => pushHistory('修改文字'));

    $('#propTime').addEventListener('input', event => {
      const layer = selectedLayer();
      if (!layer || layer.role !== 'schedule') return;
      scheduleEntry(layer.dayKey, layer.slotKey).time = event.target.value;
      updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      render();
      renderLayerList();
    });
    $('#propTime').addEventListener('change', () => pushHistory('修改时间'));

    $('#propShowTime').addEventListener('change', event => {
      const layer = selectedLayer();
      if (!layer || layer.role !== 'schedule') return;
      scheduleEntry(layer.dayKey, layer.slotKey).showTime = event.target.checked;
      updateRenderedScheduleText(layer.dayKey, layer.slotKey);
      syncScheduleForm();
      pushHistory('切换时间显示');
    });

    for (const [id, key] of commonBindings) {
      const element = $(`#${id}`);
      element.addEventListener('input', () => {
        const layer = selectedLayer();
        if (!layer) return;
        let value = Number(element.value);
        if (!Number.isFinite(value)) return;
        if (key === 'x' || key === 'y') value = snap(value);
        if (key === 'w' || key === 'h') value = Math.max(20, snap(value));

        if (layer.role === 'image' && (key === 'w' || key === 'h')) {
          const ratio = layer.aspectRatio || (layer.w / layer.h) || 1;
          if (key === 'w') {
            layer.w = value;
            layer.h = Math.max(20, value / ratio);
          } else {
            layer.h = value;
            layer.w = Math.max(20, value * ratio);
          }
        } else {
          layer[key] = value;
        }
        constrainLayer(layer);
        updateCoordinateRow(layer);
        updateSelectionStatus();
        render();
      });
      element.addEventListener('change', () => {
        renderCoordinateEditor();
        pushHistory('修改位置或大小');
      });
    }

    $('#propRotation').addEventListener('input', event => {
      const layer = selectedLayer();
      if (!layer || layer.role !== 'image') return;
      const value = Number(event.target.value);
      if (!Number.isFinite(value)) return;
      layer.rotation = normalizeAngle(value);
      updateCoordinateRow(layer);
      updateSelectionStatus();
      render();
    });
    $('#propRotation').addEventListener('change', () => pushHistory('旋转图片'));

    const textBindings = [
      ['propFontSize', 'fontSize', value => clamp(Number(value), 8, 200)],
      ['propColor', 'color', value => value],
      ['propFontFamily', 'fontFamily', value => value],
      ['propFontWeight', 'fontWeight', value => value],
      ['propAlign', 'align', value => value]
    ];

    for (const [id, key, convert] of textBindings) {
      const element = $(`#${id}`);
      element.addEventListener('input', () => {
        const layer = selectedLayer();
        if (!layer || layer.role === 'image') return;
        layer[key] = convert(element.value);
        render();
        renderLayerList();
      });
      element.addEventListener('change', () => pushHistory('修改文字样式'));
    }

    $('#propLocked').addEventListener('change', event => {
      const layer = selectedLayer();
      if (!layer) return;
      layer.locked = event.target.checked;
      renderLayerList();
      renderCoordinateEditor();
      render();
      pushHistory('切换锁定');
    });

    $('#duplicateLayerBtn').addEventListener('click', duplicateSelectedLayer);
    $('#deleteLayerBtn').addEventListener('click', deleteSelectedLayer);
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
      input.addEventListener('input', event => {
        const { day, slot, scheduleField } = event.target.dataset;
        const entry = scheduleEntry(day, slot);
        entry[scheduleField] = scheduleField === 'showTime' ? event.target.checked : event.target.value;
        updateRenderedScheduleText(day, slot);
        render();
      });
      input.addEventListener('change', () => pushHistory('编辑周表内容'));
    });

    $$('[data-slot-action]', form).forEach(button => button.addEventListener('click', () => {
      const { day, slot, slotAction } = button.dataset;
      const entry = scheduleEntry(day, slot);
      if (slotAction === 'rest') {
        entry.content = 'Zzz';
        entry.showTime = false;
      } else {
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
  }

  function syncGlobalTimeInputsFromSchedule() {
    const morning = $('#globalMorningTimeValue');
    const evening = $('#globalEveningTimeValue');
    const morningValue = scheduleEntry(DAYS[0].key, 'morning').time || '';
    const eveningValue = scheduleEntry(DAYS[0].key, 'evening').time || '';
    if (morning && document.activeElement !== morning) morning.value = morningValue;
    if (evening && document.activeElement !== evening) evening.value = eveningValue;
  }

  function syncGlobalTime(slotKey) {
    const input = slotKey === 'morning' ? $('#globalMorningTimeValue') : $('#globalEveningTimeValue');
    for (const day of DAYS) scheduleEntry(day.key, slotKey).time = input.value;
    syncScheduleForm();
    pushHistory(`同步${slotKey === 'morning' ? '早播' : '晚播'}时间`);
    toast(`${slotKey === 'morning' ? '早播' : '晚播'}时间已同步`);
  }

  function applyGlobalStyle() {
    const style = {
      fontFamily: $('#globalFontFamily').value,
      fontWeight: $('#globalFontWeight').value,
      fontSize: clamp(Number($('#globalFontSize').value), 8, 200),
      color: $('#globalColor').value
    };
    state.layers.filter(layer => layer.role === 'schedule').forEach(layer => Object.assign(layer, style));
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory('应用统一文字样式');
    toast('周表文字样式已更新');
  }

  function setMode(mode) {
    if (!state.hasTemplate) return;
    state.mode = mode;
    $$('.mode-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.mode === mode));
    $$('[data-panel]').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === mode));
    if (mode !== 'layout') state.selectedLayerId = null;
    updateInspector();
    render();
  }

  function addTextLayer() {
    if (!state.hasTemplate) return;
    const count = state.layers.filter(layer => layer.role === 'custom').length + 1;
    const layer = {
      id: uniqueId('text'),
      name: `自定义文字 ${count}`,
      role: 'custom',
      text: '双击编辑文字',
      x: Math.round(canvas.width / 2 - 120),
      y: Math.round(canvas.height / 2 - 30),
      w: 240,
      h: 60,
      rotation: 0,
      fontSize: 32,
      fontFamily: "'Microsoft YaHei', 'Noto Sans SC', sans-serif",
      fontWeight: '600',
      color: DEFAULT_TEXT_COLOR,
      align: 'center',
      locked: false,
      visible: true
    };
    state.layers.push(layer);
    setMode('layout');
    selectLayer(layer.id);
    renderLayerList();
    renderCoordinateEditor();
    render();
    pushHistory('新增文字');
  }

  async function addImageElementFromFile(file, point) {
    if (!state.hasTemplate) {
      await loadTemplateFile(file, { replace: false });
      return;
    }
    if (!isImageFile(file)) {
      toast('请选择图片文件', true);
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      const image = await loadImage(dataUrl);
      state.imageCache.set(dataUrl, image);

      const maxW = canvas.width * 0.36;
      const maxH = canvas.height * 0.36;
      const scale = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight, 1);
      const w = Math.max(20, image.naturalWidth * scale);
      const h = Math.max(20, image.naturalHeight * scale);
      const center = point || { x: canvas.width / 2, y: canvas.height / 2 };
      const x = clamp(center.x - w / 2, 0, Math.max(0, canvas.width - w));
      const y = clamp(center.y - h / 2, 0, Math.max(0, canvas.height - h));
      const count = state.layers.filter(layer => layer.role === 'image').length + 1;
      const layer = {
        id: uniqueId('image'),
        name: file.name || `图片 ${count}`,
        role: 'image',
        src: dataUrl,
        x,
        y,
        w,
        h,
        aspectRatio: image.naturalWidth / image.naturalHeight,
        rotation: 0,
        locked: false,
        visible: true
      };
      state.layers.push(layer);
      setMode('layout');
      selectLayer(layer.id);
      renderLayerList();
      renderCoordinateEditor();
      render();
      pushHistory('新增图片');
      toast('图片已添加，可拖动、缩放和旋转');
    } catch (error) {
      toast(`图片添加失败：${error.message}`, true);
    }
  }

  function setAllLocks(locked) {
    state.layers.forEach(layer => { layer.locked = locked; });
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory(locked ? '锁定全部元素' : '解锁全部元素');
    toast(locked ? '所有元素已锁定' : '所有元素已解锁');
  }

  function resetLayout() {
    const otherLayers = state.layers.filter(layer => layer.role !== 'schedule');
    state.layers = [...createDefaultLayers(canvas.width, canvas.height), ...otherLayers];
    state.selectedLayerId = null;
    renderLayerList();
    renderCoordinateEditor();
    updateInspector();
    render();
    pushHistory('恢复周表文字默认位置');
  }

  function compileScheduleLines(dayKey, slotKey) {
    const entry = scheduleEntry(dayKey, slotKey);
    const content = String(entry.content || '');
    const time = String(entry.time || '');
    const hasContent = content.trim().length > 0;
    const canShowTime = hasContent && entry.showTime && time.trim().length > 0;
    if (!hasContent) return [];

    const result = [];
    for (const templateLine of String(state.textTemplate || '{内容}').split('\n')) {
      const containsTime = templateLine.includes('{时间}');
      const containsContent = templateLine.includes('{内容}');
      if (containsTime && !canShowTime) continue;
      if (containsContent && !hasContent) continue;
      const replaced = templateLine
        .replaceAll('{内容}', content)
        .replaceAll('{时间}', canShowTime ? time : '');
      for (const line of replaced.split('\n')) {
        if (line.trim()) result.push({ text: line, kind: containsTime && !containsContent ? 'time' : 'content' });
      }
    }
    return result;
  }

  function renderedLayerText(layer) {
    if (layer.role === 'schedule') return compileScheduleLines(layer.dayKey, layer.slotKey).map(item => item.text).join(' / ');
    if (layer.role === 'custom') return layer.text || '';
    return `图片 · ${Math.round(layer.rotation || 0)}°`;
  }

  function updateRenderedScheduleText(dayKey, slotKey) {
    if (!dayKey || !slotKey) return;
    const layer = state.layers.find(item => item.role === 'schedule' && item.dayKey === dayKey && item.slotKey === slotKey);
    if (layer) updateLayerListText(layer.id);

    const contentInput = $(`[data-schedule-field="content"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const timeInput = $(`[data-schedule-field="time"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const showInput = $(`[data-schedule-field="showTime"][data-day="${dayKey}"][data-slot="${slotKey}"]`);
    const entry = scheduleEntry(dayKey, slotKey);
    if (contentInput && document.activeElement !== contentInput) contentInput.value = entry.content;
    if (timeInput && document.activeElement !== timeInput) timeInput.value = entry.time;
    if (showInput) showInput.checked = Boolean(entry.showTime);
    syncGlobalTimeInputsFromSchedule();
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!state.hasTemplate) return;
    if (state.templateImage?.complete && state.templateImage.naturalWidth) {
      ctx.drawImage(state.templateImage, 0, 0, canvas.width, canvas.height);
    }
    for (const layer of state.layers) {
      if (layer.visible) drawLayer(ctx, layer);
    }
    if (state.mode === 'layout' && state.showGuides) drawGuides();
    if (state.mode === 'layout' && state.showTextBoxGuides) drawElementGuides();
    if (state.mode === 'layout' && selectedLayer()) drawSelection(selectedLayer());
  }

  function drawLayer(targetCtx, layer) {
    if (layer.role === 'image') drawImageLayer(targetCtx, layer);
    else drawTextLayer(targetCtx, layer);
  }

  function drawImageLayer(targetCtx, layer) {
    const image = state.imageCache.get(layer.src);
    if (!image?.complete || !image.naturalWidth) return;
    const center = layerCenter(layer);
    targetCtx.save();
    targetCtx.translate(center.x, center.y);
    targetCtx.rotate(degToRad(layer.rotation || 0));
    targetCtx.drawImage(image, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
    targetCtx.restore();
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

  function drawElementGuides() {
    const selected = selectedLayer();
    ctx.save();
    ctx.lineWidth = 1;

    for (const layer of state.layers) {
      if (!layer.visible) continue;
      const isSelected = selected?.id === layer.id;
      ctx.strokeStyle = isSelected ? 'rgba(69, 73, 185, .88)' : 'rgba(77, 84, 210, .34)';
      ctx.setLineDash(layer.locked ? [5, 4] : []);
      if (layer.role === 'image') {
        drawRotatedRect(ctx, layer);
        drawRotatedCenterCross(ctx, layer);
      } else {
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
    }

    if (selected) {
      const center = layerCenter(selected);
      ctx.strokeStyle = 'rgba(49, 57, 170, .62)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([10, 7]);
      ctx.beginPath(); ctx.moveTo(center.x, 0); ctx.lineTo(center.x, canvas.height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, center.y); ctx.lineTo(canvas.width, center.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#4549b9';
      ctx.beginPath(); ctx.arc(center.x, center.y, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawRotatedRect(targetCtx, layer) {
    const corners = layerCorners(layer);
    targetCtx.beginPath();
    targetCtx.moveTo(corners[0].x, corners[0].y);
    for (let index = 1; index < corners.length; index++) targetCtx.lineTo(corners[index].x, corners[index].y);
    targetCtx.closePath();
    targetCtx.stroke();
  }

  function drawRotatedCenterCross(targetCtx, layer) {
    const center = layerCenter(layer);
    const horizontalStart = localToWorld(layer, -layer.w / 2, 0);
    const horizontalEnd = localToWorld(layer, layer.w / 2, 0);
    const verticalStart = localToWorld(layer, 0, -layer.h / 2);
    const verticalEnd = localToWorld(layer, 0, layer.h / 2);
    targetCtx.setLineDash([4, 4]);
    targetCtx.beginPath(); targetCtx.moveTo(horizontalStart.x, horizontalStart.y); targetCtx.lineTo(horizontalEnd.x, horizontalEnd.y); targetCtx.stroke();
    targetCtx.beginPath(); targetCtx.moveTo(verticalStart.x, verticalStart.y); targetCtx.lineTo(verticalEnd.x, verticalEnd.y); targetCtx.stroke();
    targetCtx.beginPath(); targetCtx.arc(center.x, center.y, 2, 0, Math.PI * 2); targetCtx.fill();
  }

  function drawSelection(layer) {
    ctx.save();
    ctx.strokeStyle = layer.locked ? '#8b91a8' : '#4d54d2';
    ctx.fillStyle = 'rgba(77, 84, 210, .08)';
    ctx.lineWidth = 2;
    ctx.setLineDash(layer.locked ? [6, 5] : []);

    if (layer.role === 'image') {
      const corners = layerCorners(layer);
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      corners.slice(1).forEach(point => ctx.lineTo(point.x, point.y));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      if (!layer.locked) {
        const handles = selectionHandles(layer);
        const rotateHandle = handles.find(handle => handle.name === 'rotate');
        const topCenter = localToWorld(layer, 0, -layer.h / 2);
        ctx.strokeStyle = '#4d54d2';
        ctx.beginPath(); ctx.moveTo(topCenter.x, topCenter.y); ctx.lineTo(rotateHandle.x, rotateHandle.y); ctx.stroke();
        for (const handle of handles) drawHandle(handle, handle.name === 'rotate');
      }
      const labelPoint = corners.reduce((best, point) => point.y < best.y ? point : best, corners[0]);
      drawSelectionLabel(layer, labelPoint.x, Math.max(16, labelPoint.y - 8));
    } else {
      ctx.fillRect(layer.x, layer.y, layer.w, layer.h);
      ctx.strokeRect(layer.x, layer.y, layer.w, layer.h);
      ctx.setLineDash([]);
      if (!layer.locked) selectionHandles(layer).forEach(handle => drawHandle(handle, false));
      drawSelectionLabel(layer, layer.x, Math.max(16, layer.y - 7));
    }
    ctx.restore();
  }

  function drawHandle(handle, round) {
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#4d54d2';
    ctx.lineWidth = 2;
    if (round) {
      ctx.beginPath(); ctx.arc(handle.x, handle.y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else {
      ctx.fillRect(handle.x - 5, handle.y - 5, 10, 10);
      ctx.strokeRect(handle.x - 5, handle.y - 5, 10, 10);
    }
  }

  function drawSelectionLabel(layer, x, y) {
    ctx.font = '600 14px Arial';
    ctx.fillStyle = '#343aa8';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    const angle = layer.role === 'image' ? ` · ${Math.round(layer.rotation || 0)}°` : '';
    ctx.fillText(`${Math.round(layer.x)}, ${Math.round(layer.y)} · ${Math.round(layer.w)} × ${Math.round(layer.h)}${angle}`, x, y);
  }

  function layerCenter(layer) {
    return { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2 };
  }

  function localToWorld(layer, localX, localY) {
    const center = layerCenter(layer);
    const angle = degToRad(layer.rotation || 0);
    return {
      x: center.x + localX * Math.cos(angle) - localY * Math.sin(angle),
      y: center.y + localX * Math.sin(angle) + localY * Math.cos(angle)
    };
  }

  function worldToLocal(layer, worldX, worldY) {
    const center = layerCenter(layer);
    const angle = -degToRad(layer.rotation || 0);
    const dx = worldX - center.x;
    const dy = worldY - center.y;
    return {
      x: dx * Math.cos(angle) - dy * Math.sin(angle),
      y: dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  }

  function layerCorners(layer) {
    if (layer.role !== 'image') {
      return [
        { x: layer.x, y: layer.y },
        { x: layer.x + layer.w, y: layer.y },
        { x: layer.x + layer.w, y: layer.y + layer.h },
        { x: layer.x, y: layer.y + layer.h }
      ];
    }
    return [
      localToWorld(layer, -layer.w / 2, -layer.h / 2),
      localToWorld(layer, layer.w / 2, -layer.h / 2),
      localToWorld(layer, layer.w / 2, layer.h / 2),
      localToWorld(layer, -layer.w / 2, layer.h / 2)
    ];
  }

  function selectionHandles(layer) {
    if (layer.role === 'image') {
      const corners = layerCorners(layer);
      return [
        { name: 'nw', ...corners[0] },
        { name: 'ne', ...corners[1] },
        { name: 'se', ...corners[2] },
        { name: 'sw', ...corners[3] },
        { name: 'rotate', ...localToWorld(layer, 0, -layer.h / 2 - 34) }
      ];
    }
    return [
      { name: 'nw', x: layer.x, y: layer.y },
      { name: 'ne', x: layer.x + layer.w, y: layer.y },
      { name: 'sw', x: layer.x, y: layer.y + layer.h },
      { name: 'se', x: layer.x + layer.w, y: layer.y + layer.h }
    ];
  }

  function hitLayer(x, y) {
    for (let index = state.layers.length - 1; index >= 0; index--) {
      const layer = state.layers[index];
      if (!layer.visible) continue;
      if (layer.role === 'image') {
        const local = worldToLocal(layer, x, y);
        if (Math.abs(local.x) <= layer.w / 2 && Math.abs(local.y) <= layer.h / 2) return layer;
      } else if (x >= layer.x && x <= layer.x + layer.w && y >= layer.y && y <= layer.y + layer.h) {
        return layer;
      }
    }
    return null;
  }

  function hitHandle(layer, x, y) {
    const radius = 14;
    return selectionHandles(layer).find(handle => Math.hypot(x - handle.x, y - handle.y) <= radius) || null;
  }

  function canvasPoint(event) {
    return canvasPointFromClient(event.clientX, event.clientY);
  }

  function canvasPointFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) * canvas.width / rect.width, 0, canvas.width),
      y: clamp((clientY - rect.top) * canvas.height / rect.height, 0, canvas.height)
    };
  }

  function onPointerDown(event) {
    if (!state.hasTemplate || state.mode !== 'layout') return;
    const point = canvasPoint(event);
    const current = selectedLayer();
    const handle = current && !current.locked ? hitHandle(current, point.x, point.y) : null;

    if (handle) {
      if (current.role === 'image' && handle.name === 'rotate') {
        const center = layerCenter(current);
        state.drag = {
          type: 'rotate-image',
          center,
          startAngle: Math.atan2(point.y - center.y, point.x - center.x),
          initialRotation: current.rotation || 0
        };
      } else if (current.role === 'image') {
        const center = layerCenter(current);
        state.drag = {
          type: 'scale-image',
          center,
          startDistance: Math.max(1, Math.hypot(point.x - center.x, point.y - center.y)),
          initial: deepClone(current)
        };
      } else {
        state.drag = {
          type: 'resize-text',
          handle: handle.name,
          startX: point.x,
          startY: point.y,
          initial: deepClone(current)
        };
      }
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
    state.drag = {
      type: 'move',
      startX: point.x,
      startY: point.y,
      initial: deepClone(layer)
    };
    canvas.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event) {
    if (!state.drag) return;
    const point = canvasPoint(event);
    const layer = selectedLayer();
    if (!layer) return;

    if (state.drag.type === 'move') {
      const dx = point.x - state.drag.startX;
      const dy = point.y - state.drag.startY;
      layer.x = snap(state.drag.initial.x + dx);
      layer.y = snap(state.drag.initial.y + dy);
      constrainLayer(layer);
    } else if (state.drag.type === 'resize-text') {
      resizeTextLayer(layer, point);
    } else if (state.drag.type === 'scale-image') {
      const distance = Math.max(1, Math.hypot(point.x - state.drag.center.x, point.y - state.drag.center.y));
      let factor = distance / state.drag.startDistance;
      factor = clamp(factor, 0.05, 20);
      const initial = state.drag.initial;
      const newW = Math.max(20, initial.w * factor);
      const newH = Math.max(20, initial.h * factor);
      layer.w = newW;
      layer.h = newH;
      layer.x = state.drag.center.x - newW / 2;
      layer.y = state.drag.center.y - newH / 2;
      constrainLayer(layer);
    } else if (state.drag.type === 'rotate-image') {
      const angle = Math.atan2(point.y - state.drag.center.y, point.x - state.drag.center.x);
      let rotation = state.drag.initialRotation + radToDeg(angle - state.drag.startAngle);
      if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
      layer.rotation = normalizeAngle(rotation);
    }

    updateInspectorFields();
    updateCoordinateRow(layer);
    updateSelectionStatus();
    render();
  }

  function resizeTextLayer(layer, point) {
    const drag = state.drag;
    const dx = point.x - drag.startX;
    const dy = point.y - drag.startY;
    const initial = drag.initial;
    let x = initial.x;
    let y = initial.y;
    let w = initial.w;
    let h = initial.h;
    const handle = drag.handle;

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
    layer.x = x;
    layer.y = y;
    layer.w = w;
    layer.h = h;
    constrainLayer(layer);
  }

  function onPointerUp(event) {
    if (!state.drag) return;
    const type = state.drag.type;
    state.drag = null;
    try { canvas.releasePointerCapture(event.pointerId); } catch (_) {}
    renderLayerList();
    renderCoordinateEditor();
    pushHistory(type === 'rotate-image' ? '旋转图片' : type === 'scale-image' ? '缩放图片' : '移动或缩放元素');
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
        pushHistory('切换锁定');
      });
      list.appendChild(item);
    }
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
        ${coordinateInput(layer, 'h')}
        ${coordinateInput(layer, 'rotation')}`;
      $('.coord-layer-name', row).addEventListener('click', () => selectLayer(layer.id));
      $$('[data-coordinate]', row).forEach(input => {
        input.addEventListener('input', event => {
          if (layer.locked) return;
          const key = event.target.dataset.coordinate;
          let value = Number(event.target.value);
          if (!Number.isFinite(value)) return;
          if (key === 'rotation') {
            if (layer.role !== 'image') return;
            layer.rotation = normalizeAngle(value);
          } else if (key === 'w' || key === 'h') {
            value = Math.max(20, snap(value));
            if (layer.role === 'image') {
              const ratio = layer.aspectRatio || (layer.w / layer.h) || 1;
              if (key === 'w') {
                layer.w = value;
                layer.h = Math.max(20, value / ratio);
              } else {
                layer.h = value;
                layer.w = Math.max(20, value * ratio);
              }
            } else {
              layer[key] = value;
            }
          } else {
            layer[key] = snap(value);
          }
          constrainLayer(layer);
          updateCoordinateRow(layer);
          if (layer.id === state.selectedLayerId) updateInspectorFields();
          updateSelectionStatus();
          render();
        });
        input.addEventListener('change', () => pushHistory('直接编辑坐标'));
      });
      editor.appendChild(row);
    }
  }

  function coordinateInput(layer, key) {
    const isRotation = key === 'rotation';
    const disabled = layer.locked || (isRotation && layer.role !== 'image');
    const value = isRotation ? Math.round(layer.rotation || 0) : Math.round(layer[key]);
    return `<input type="number" step="1" data-coordinate="${key}" value="${value}" ${disabled ? 'disabled' : ''} aria-label="${escapeHtml(layer.name)} ${key}">`;
  }

  function updateCoordinateRow(layer) {
    const row = $(`.coordinate-row[data-coord-layer-id="${cssEscape(layer.id)}"]`);
    if (!row) return;
    ['x', 'y', 'w', 'h', 'rotation'].forEach(key => {
      const input = $(`[data-coordinate="${key}"]`, row);
      if (!input || document.activeElement === input) return;
      input.value = Math.round(key === 'rotation' ? (layer.rotation || 0) : layer[key]);
    });
  }

  function constrainLayer(layer) {
    layer.w = clamp(Number(layer.w) || 20, 20, Math.max(20, canvas.width));
    layer.h = clamp(Number(layer.h) || 20, 20, Math.max(20, canvas.height));
    layer.x = clamp(Number(layer.x) || 0, 0, Math.max(0, canvas.width - layer.w));
    layer.y = clamp(Number(layer.y) || 0, 0, Math.max(0, canvas.height - layer.h));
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
      toast('当前范围至少需要两个已解锁元素', true);
      return;
    }
    if ((action === 'distribute-x' || action === 'distribute-y') && layers.length < 3) {
      toast('分散排列至少需要三个已解锁元素', true);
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
    pushHistory('自动对齐');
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
    $('#inspectorHint').textContent = available ? layer.name : (state.hasTemplate ? '先选择一个元素' : '加载模板后选择元素');
    if (available) updateInspectorFields();
    updateSelectionStatus();
  }

  function updateInspectorFields() {
    const layer = selectedLayer();
    if (!layer) return;
    const isImage = layer.role === 'image';
    const isSchedule = layer.role === 'schedule';

    $('#textInspectorFields').classList.toggle('hidden', isImage);
    $('#typographyFields').classList.toggle('hidden', isImage);
    $('#imageInspectorFields').classList.toggle('hidden', !isImage);
    $('#propRotationLabel').classList.toggle('hidden', !isImage);

    if (isImage) {
      $('#imageInspectorName').textContent = layer.name;
      $('#propRotation').value = Math.round(layer.rotation || 0);
    } else {
      if ($('#propTextLabel').firstChild) $('#propTextLabel').firstChild.textContent = isSchedule ? '内容\n                ' : '文字\n                ';
      $('#propText').value = isSchedule ? scheduleEntry(layer.dayKey, layer.slotKey).content : (layer.text || '');
      $('#scheduleInspectorFields').classList.toggle('hidden', !isSchedule);
      if (isSchedule) {
        const entry = scheduleEntry(layer.dayKey, layer.slotKey);
        $('#scheduleInspectorTitle').textContent = `${DAYS.find(day => day.key === layer.dayKey)?.name || ''} · ${SLOTS.find(slot => slot.key === layer.slotKey)?.name || ''}`;
        $('#propTime').value = entry.time;
        $('#propShowTime').checked = Boolean(entry.showTime);
      }
      $('#propFontSize').value = Math.round(layer.fontSize);
      $('#propColor').value = layer.color;
      $('#propFontFamily').value = layer.fontFamily;
      $('#propFontWeight').value = layer.fontWeight;
      $('#propAlign').value = layer.align;
    }

    $('#propX').value = Math.round(layer.x);
    $('#propY').value = Math.round(layer.y);
    $('#propW').value = Math.round(layer.w);
    $('#propH').value = Math.round(layer.h);
    $('#propLocked').checked = Boolean(layer.locked);
    $('#duplicateLayerBtn').disabled = isSchedule;
    $('#deleteLayerBtn').disabled = isSchedule;
  }

  function updateSelectionStatus() {
    const layer = selectedLayer();
    if (!layer) {
      $('#selectionStatus').textContent = state.hasTemplate ? '未选择元素' : '请先加载图片模板';
      return;
    }
    const angle = layer.role === 'image' ? ` / ${Math.round(layer.rotation || 0)}°` : '';
    $('#selectionStatus').textContent = `${layer.name} · x ${Math.round(layer.x)} / y ${Math.round(layer.y)} / ${Math.round(layer.w)} × ${Math.round(layer.h)}${angle}`;
  }

  function duplicateSelectedLayer() {
    const layer = selectedLayer();
    if (!layer || layer.role === 'schedule') return;
    const copy = {
      ...deepClone(layer),
      id: uniqueId(layer.role === 'image' ? 'image' : 'text'),
      name: `${layer.name} 副本`,
      x: layer.x + 16,
      y: layer.y + 16,
      locked: false
    };
    constrainLayer(copy);
    state.layers.push(copy);
    selectLayer(copy.id);
    renderLayerList();
    renderCoordinateEditor();
    render();
    pushHistory('复制元素');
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
    pushHistory('删除元素');
  }

  async function loadTemplateFile(file, options = {}) {
    if (!isImageFile(file)) {
      toast('请选择图片文件', true);
      return;
    }
    try {
      const savedTemplate = await readTemplateData(file);
      if (savedTemplate) {
        const dataUrl = await fileToDataUrl(file);
        await restoreTemplateData(savedTemplate, dataUrl, file.name);
        toast('保存的模板已加载');
        return;
      }

      const dataUrl = await fileToDataUrl(file);
      const wasReady = state.hasTemplate;
      await setTemplateFromDataUrl(dataUrl, { name: file.name, scaleLayers: true });
      state.selectedLayerId = null;
      renderLayerList();
      renderCoordinateEditor();
      updateInspector();
      setMode('generate');
      fitCanvas();
      render();
      if (!wasReady) resetHistory('加载图片模板');
      else pushHistory('更换图片模板');
      toast(wasReady ? '图片模板已更换' : '图片模板已加载');
    } catch (error) {
      toast(`模板加载失败：${error.message}`, true);
    }
  }

  async function setTemplateFromDataUrl(dataUrl, options = {}) {
    const image = await loadImage(dataUrl);
    const previousWidth = state.hasTemplate ? canvas.width : DESIGN_BASE_WIDTH;
    const previousHeight = state.hasTemplate ? canvas.height : DESIGN_BASE_HEIGHT;
    state.templateImage = image;
    state.templateDataUrl = dataUrl;
    state.templateName = options.name || '图片模板';
    resizeCanvasToImage(image);
    if (options.scaleLayers) scaleLayers(previousWidth, previousHeight, canvas.width, canvas.height);
    setTemplateReady(true);
  }

  function scaleLayers(fromWidth, fromHeight, toWidth, toHeight) {
    if (!fromWidth || !fromHeight || !toWidth || !toHeight) return;
    const scaleX = toWidth / fromWidth;
    const scaleY = toHeight / fromHeight;
    const fontScale = Math.sqrt(scaleX * scaleY);
    for (const layer of state.layers) {
      layer.x *= scaleX;
      layer.y *= scaleY;
      if (layer.role === 'image') {
        layer.w *= fontScale;
        layer.h *= fontScale;
      } else {
        layer.w *= scaleX;
        layer.h *= scaleY;
        layer.fontSize = Math.max(8, layer.fontSize * fontScale);
      }
      constrainLayer(layer);
    }
  }

  function setTemplateReady(ready) {
    state.hasTemplate = Boolean(ready);
    document.body.classList.toggle('no-template', !state.hasTemplate);
    $('#canvasEmptyState').classList.toggle('hidden', state.hasTemplate);
    $('#canvasWrap').classList.toggle('hidden', !state.hasTemplate);
    $$('[data-requires-template]').forEach(element => { element.disabled = !state.hasTemplate; });

    for (const panel of [$('[data-panel="generate"]'), $('[data-panel="layout"]')].filter(Boolean)) {
      $$('input, textarea, select, button', panel).forEach(element => { element.disabled = !state.hasTemplate; });
    }
    $$('[data-template-empty-note]').forEach(note => note.classList.toggle('hidden', state.hasTemplate));

    $('#canvasStatus').textContent = state.hasTemplate ? `${canvas.width} × ${canvas.height} px` : '尚未加载模板';
    $('#templateStatusTitle').textContent = state.hasTemplate ? (state.templateName || '已加载图片') : '尚未加载图片';
    $('#templateStatusText').textContent = state.hasTemplate
      ? `${canvas.width} × ${canvas.height} px · 拖入图片可添加到画布`
      : '加载后会自动建立 7 天 × 2 个时段的文字框';
    updateHistoryButtons();
    updateInspector();
  }

  function resizeCanvasToImage(image) {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    $('#canvasStatus').textContent = `${canvas.width} × ${canvas.height} px`;
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('无法读取图片'));
      image.src = url;
    });
  }

  async function preloadImageLayers(layers) {
    const sources = [...new Set(layers.filter(layer => layer.role === 'image').map(layer => layer.src))];
    const newCache = new Map();
    await Promise.all(sources.map(async source => {
      const image = await loadImage(source);
      newCache.set(source, image);
    }));
    state.imageCache = newCache;
  }

  function buildTemplateData() {
    if (!state.hasTemplate) throw new Error('请先加载图片模板');
    return {
      canvas: { width: canvas.width, height: canvas.height },
      templateName: state.templateName || '图片模板',
      settings: {
        textTemplate: state.textTemplate,
        showGuides: state.showGuides,
        showTextBoxGuides: state.showTextBoxGuides,
        snapToGrid: state.snapToGrid
      },
      schedule: deepClone(state.schedule),
      layers: deepClone(state.layers)
    };
  }

  async function saveTemplatePng() {
    try {
      const output = composeTemplateCanvas();
      const pngBlob = await canvasToBlob(output, 'image/png');
      const templateBlob = await embedTemplateData(pngBlob, buildTemplateData());
      downloadBlob(templateBlob, `lazy-pig-weekly-template-${dateStamp()}.png`);
      toast('模板已保存，重新加载后会恢复当前内容');
    } catch (error) {
      toast(`保存失败：${error.message}`, true);
    }
  }

  async function restoreTemplateData(raw, templateDataUrl, fallbackName = '保存的模板') {
    const templateImage = await loadImage(templateDataUrl);
    const project = normalizeTemplateData(raw, templateImage.naturalWidth, templateImage.naturalHeight);
    const oldCache = state.imageCache;
    try {
      await preloadImageLayers(project.layers);
    } catch (error) {
      state.imageCache = oldCache;
      throw new Error(`模板中的图片无法读取：${error.message}`);
    }

    state.templateImage = templateImage;
    state.templateDataUrl = templateDataUrl;
    state.templateName = project.templateName || fallbackName;
    resizeCanvasToImage(templateImage);
    state.schedule = project.schedule;
    state.layers = project.layers;
    state.textTemplate = project.settings.textTemplate;
    state.showGuides = project.settings.showGuides;
    state.showTextBoxGuides = project.settings.showTextBoxGuides;
    state.snapToGrid = project.settings.snapToGrid;
    state.selectedLayerId = null;

    $('#textTemplate').value = state.textTemplate;
    $('#showGuides').checked = state.showGuides;
    $('#showTextBoxGuides').checked = state.showTextBoxGuides;
    $('#snapToGrid').checked = state.snapToGrid;

    setTemplateReady(true);
    buildScheduleForm();
    renderLayerList();
    renderCoordinateEditor();
    setMode('generate');
    fitCanvas();
    render();
    resetHistory('加载保存的模板');
  }

  function normalizeTemplateData(raw, width, height) {
    if (!raw || typeof raw !== 'object') throw new Error('图片中的编辑内容无法读取');
    if (!Array.isArray(raw.layers)) throw new Error('图片中的画布元素不完整');

    const project = {
      templateName: String(raw.templateName || '图片模板'),
      settings: {
        textTemplate: String(raw.settings?.textTemplate || '{内容}\n{时间}'),
        showGuides: raw.settings?.showGuides !== false,
        showTextBoxGuides: raw.settings?.showTextBoxGuides !== false,
        snapToGrid: raw.settings?.snapToGrid !== false
      },
      schedule: normalizeCurrentSchedule(raw.schedule),
      layers: raw.layers.map(normalizeCurrentLayer).filter(Boolean)
    };

    ensureCurrentScheduleLayers(project.layers, width || DESIGN_BASE_WIDTH, height || DESIGN_BASE_HEIGHT);
    orderLayers(project.layers);
    return project;
  }

  function normalizeCurrentSchedule(rawSchedule) {
    const schedule = createDefaultSchedule();
    for (const day of DAYS) {
      for (const slot of SLOTS) {
        const source = rawSchedule?.[day.key]?.[slot.key];
        if (!source || typeof source !== 'object') continue;
        schedule[day.key][slot.key] = createEmptySlotEntry({
          content: String(source.content ?? ''),
          time: String(source.time ?? ''),
          showTime: Boolean(source.showTime)
        });
      }
    }
    return schedule;
  }

  function normalizeCurrentLayer(layer) {
    if (!layer || typeof layer.id !== 'string') return null;
    const role = layer.role;
    if (!['schedule', 'custom', 'image'].includes(role)) return null;
    const normalized = {
      ...layer,
      id: String(layer.id),
      name: String(layer.name || layer.id),
      role,
      x: Number(layer.x) || 0,
      y: Number(layer.y) || 0,
      w: Math.max(20, Number(layer.w) || 20),
      h: Math.max(20, Number(layer.h) || 20),
      rotation: role === 'image' ? normalizeAngle(Number(layer.rotation) || 0) : 0,
      locked: Boolean(layer.locked),
      visible: layer.visible !== false
    };

    if (role === 'image') {
      if (typeof layer.src !== 'string' || !layer.src.startsWith('data:image/')) return null;
      normalized.src = layer.src;
      normalized.aspectRatio = Number(layer.aspectRatio) || normalized.w / normalized.h || 1;
      return normalized;
    }

    normalized.fontSize = Number(layer.fontSize) || DEFAULT_FONT_SIZE;
    normalized.timeScale = Number(layer.timeScale) || 0.9;
    normalized.fontFamily = String(layer.fontFamily || DEFAULT_FONT_FAMILY);
    normalized.fontWeight = String(layer.fontWeight || DEFAULT_FONT_WEIGHT);
    normalized.color = String(layer.color || DEFAULT_TEXT_COLOR);
    normalized.align = ['left', 'center', 'right'].includes(layer.align) ? layer.align : 'center';

    if (role === 'schedule') {
      if (!DAYS.some(day => day.key === layer.dayKey) || !SLOTS.some(slot => slot.key === layer.slotKey)) return null;
      normalized.dayKey = layer.dayKey;
      normalized.slotKey = layer.slotKey;
    } else {
      normalized.text = String(layer.text ?? '');
    }
    return normalized;
  }

  function ensureCurrentScheduleLayers(layers, width, height) {
    for (const day of DAYS) {
      for (const slot of SLOTS) {
        if (!layers.some(layer => layer.role === 'schedule' && layer.dayKey === day.key && layer.slotKey === slot.key)) {
          layers.unshift(createScheduleLayer(day.key, slot.key, {}, width, height));
        }
      }
    }
  }

  function orderLayers(layers) {
    const scheduleLayers = [];
    for (const day of DAYS) {
      for (const slot of SLOTS) {
        const layer = layers.find(item => item.role === 'schedule' && item.dayKey === day.key && item.slotKey === slot.key);
        if (layer) scheduleLayers.push(layer);
      }
    }
    const others = layers.filter(layer => layer.role !== 'schedule');
    layers.splice(0, layers.length, ...scheduleLayers, ...others);
  }

  function composeTemplateCanvas() {
    if (!state.hasTemplate) throw new Error('请先加载图片模板');
    const output = document.createElement('canvas');
    output.width = canvas.width;
    output.height = canvas.height;
    output.getContext('2d', { alpha: true }).drawImage(state.templateImage, 0, 0, output.width, output.height);
    return output;
  }

  function composeCanvas() {
    const output = composeTemplateCanvas();
    const outputCtx = output.getContext('2d', { alpha: true });
    for (const layer of state.layers) if (layer.visible) drawLayer(outputCtx, layer);
    return output;
  }

  async function exportJson() {
    try {
      const json = JSON.stringify(buildTemplateData(), null, 2);
      downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), `lazy-pig-weekly-${dateStamp()}.json`);
      toast('编辑数据已导出');
    } catch (error) {
      toast(`导出失败：${error.message}`, true);
    }
  }

  async function exportPng() {
    try {
      const output = composeCanvas();
      const blob = await canvasToBlob(output, 'image/png');
      downloadBlob(blob, `lazy-pig-weekly-${dateStamp()}.png`);
      toast('PNG 已导出');
    } catch (error) {
      toast(`导出失败：${error.message}`, true);
    }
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

  function snapshotState(label) {
    return {
      label,
      schedule: deepClone(state.schedule),
      layers: deepClone(state.layers),
      textTemplate: state.textTemplate,
      showGuides: state.showGuides,
      showTextBoxGuides: state.showTextBoxGuides,
      snapToGrid: state.snapToGrid,
      templateName: state.templateName,
      templateDataUrl: state.templateDataUrl
    };
  }

  function resetHistory(label = '初始化') {
    state.history = [];
    state.historyIndex = -1;
    if (state.hasTemplate) {
      state.history.push(snapshotState(label));
      state.historyIndex = 0;
    }
    updateHistoryButtons();
  }

  function pushHistory(label) {
    if (!state.hasTemplate) return;
    const snapshot = snapshotState(label);
    if (state.historyIndex >= 0) {
      const current = state.history[state.historyIndex];
      if (JSON.stringify(stripHistoryLabel(current)) === JSON.stringify(stripHistoryLabel(snapshot))) return;
    }
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(snapshot);
    if (state.history.length > 40) state.history.shift();
    state.historyIndex = state.history.length - 1;
    updateHistoryButtons();
  }

  function stripHistoryLabel(snapshot) {
    const copy = { ...snapshot };
    delete copy.label;
    return copy;
  }

  async function undo() {
    if (state.historyIndex <= 0) return;
    state.historyIndex -= 1;
    await restoreHistorySnapshot(state.history[state.historyIndex]);
  }

  async function redo() {
    if (state.historyIndex >= state.history.length - 1) return;
    state.historyIndex += 1;
    await restoreHistorySnapshot(state.history[state.historyIndex]);
  }

  async function restoreHistorySnapshot(snapshot) {
    try {
      const templateImage = await loadImage(snapshot.templateDataUrl);
      await preloadImageLayers(snapshot.layers);
      state.templateImage = templateImage;
      state.templateDataUrl = snapshot.templateDataUrl;
      state.templateName = snapshot.templateName;
      resizeCanvasToImage(templateImage);
      state.schedule = deepClone(snapshot.schedule);
      state.layers = deepClone(snapshot.layers);
      state.textTemplate = snapshot.textTemplate;
      state.showGuides = snapshot.showGuides;
      state.showTextBoxGuides = snapshot.showTextBoxGuides;
      state.snapToGrid = snapshot.snapToGrid;
      state.selectedLayerId = null;
      $('#textTemplate').value = state.textTemplate;
      $('#showGuides').checked = state.showGuides;
      $('#showTextBoxGuides').checked = state.showTextBoxGuides;
      $('#snapToGrid').checked = state.snapToGrid;
      setTemplateReady(true);
      buildScheduleForm();
      renderLayerList();
      renderCoordinateEditor();
      updateInspector();
      fitCanvas();
      render();
      updateHistoryButtons();
    } catch (error) {
      toast(`无法恢复：${error.message}`, true);
    }
  }

  function updateHistoryButtons() {
    $('#undoBtn').disabled = state.historyIndex <= 0;
    $('#redoBtn').disabled = state.historyIndex < 0 || state.historyIndex >= state.history.length - 1;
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
      if (state.hasTemplate) saveTemplatePng();
      return;
    }
    if (state.mode !== 'layout' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const layer = selectedLayer();
    if (!layer || layer.locked) return;

    if ((event.key === 'Delete' || event.key === 'Backspace') && layer.role !== 'schedule') {
      event.preventDefault();
      deleteSelectedLayer();
      return;
    }

    const delta = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') layer.x -= delta;
    else if (event.key === 'ArrowRight') layer.x += delta;
    else if (event.key === 'ArrowUp') layer.y -= delta;
    else if (event.key === 'ArrowDown') layer.y += delta;
    else return;

    event.preventDefault();
    constrainLayer(layer);
    updateInspectorFields();
    updateCoordinateRow(layer);
    updateSelectionStatus();
    render();
  }

  function snap(value) {
    return state.snapToGrid ? Math.round(value / 4) * 4 : Math.round(value);
  }

  function normalizeAngle(value) {
    let angle = Number(value) || 0;
    angle = ((angle + 180) % 360 + 360) % 360 - 180;
    return angle;
  }

  function isImageFile(file) {
    const name = String(file?.name || '').toLowerCase();
    return String(file?.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('文件读取失败'));
      reader.readAsDataURL(file);
    });
  }

  async function embedTemplateData(pngBlob, data) {
    const png = new Uint8Array(await pngBlob.arrayBuffer());
    assertPng(png);
    const iendOffset = findPngChunkOffset(png, 'IEND');
    if (iendOffset < 0) throw new Error('生成的 PNG 不完整');

    const keyword = new TextEncoder().encode(PNG_DATA_KEY);
    const text = new TextEncoder().encode(JSON.stringify(data));
    const chunkData = concatBytes(keyword, new Uint8Array([0, 0, 0, 0, 0]), text);
    const chunk = createPngChunk('iTXt', chunkData);
    const result = concatBytes(png.subarray(0, iendOffset), chunk, png.subarray(iendOffset));
    return new Blob([result], { type: 'image/png' });
  }

  async function readTemplateData(file) {
    if (!String(file?.name || '').toLowerCase().endsWith('.png') && file?.type !== 'image/png') return null;
    const png = new Uint8Array(await file.arrayBuffer());
    assertPng(png);
    let offset = 8;

    while (offset + 12 <= png.length) {
      const length = readUint32(png, offset);
      const type = readAscii(png, offset + 4, 4);
      const dataStart = offset + 8;
      const nextOffset = dataStart + length + 4;
      if (nextOffset > png.length) throw new Error('PNG 文件不完整');

      if (type === 'iTXt') {
        const data = png.subarray(dataStart, dataStart + length);
        const parsed = parseInternationalTextChunk(data);
        if (parsed?.keyword === PNG_DATA_KEY) return JSON.parse(parsed.text);
      }
      if (type === 'IEND') break;
      offset = nextOffset;
    }
    return null;
  }

  function parseInternationalTextChunk(data) {
    const keywordEnd = data.indexOf(0);
    if (keywordEnd < 1) return null;
    const keyword = readAscii(data, 0, keywordEnd);
    let offset = keywordEnd + 1;
    if (offset + 2 > data.length) return null;
    const compressionFlag = data[offset++];
    offset += 1;

    const languageEnd = data.indexOf(0, offset);
    if (languageEnd < 0) return null;
    offset = languageEnd + 1;
    const translatedEnd = data.indexOf(0, offset);
    if (translatedEnd < 0) return null;
    offset = translatedEnd + 1;
    if (compressionFlag !== 0) return null;

    return { keyword, text: new TextDecoder().decode(data.subarray(offset)) };
  }

  function assertPng(bytes) {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < signature.length || signature.some((value, index) => bytes[index] !== value)) {
      throw new Error('这不是有效的 PNG 图片');
    }
  }

  function findPngChunkOffset(bytes, wantedType) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = readUint32(bytes, offset);
      const type = readAscii(bytes, offset + 4, 4);
      if (type === wantedType) return offset;
      offset += 12 + length;
    }
    return -1;
  }

  function createPngChunk(type, data) {
    const typeBytes = new TextEncoder().encode(type);
    const chunk = new Uint8Array(12 + data.length);
    writeUint32(chunk, 0, data.length);
    chunk.set(typeBytes, 4);
    chunk.set(data, 8);
    writeUint32(chunk, 8 + data.length, crc32(concatBytes(typeBytes, data)));
    return chunk;
  }

  function readUint32(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
  }

  function writeUint32(bytes, offset, value) {
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value >>> 0, false);
  }

  function readAscii(bytes, offset, length) {
    let result = '';
    for (let index = 0; index < length; index += 1) result += String.fromCharCode(bytes[offset + index]);
    return result;
  }

  function concatBytes(...parts) {
    const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      result.set(part, offset);
      offset += part.length;
    }
    return result;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function canvasToBlob(canvasElement, type) {
    return new Promise((resolve, reject) => {
      try {
        canvasElement.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成图片')), type);
      } catch (error) {
        reject(error);
      }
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

  function uniqueId(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

  init().catch(error => {
    console.error(error);
    toast(`初始化失败：${error.message}`, true);
  });
})();
