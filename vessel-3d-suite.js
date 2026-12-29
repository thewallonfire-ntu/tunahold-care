/* ==========================================================================
   TUNAHOLD CARE — UNIFIED 3D VESSEL SUITE (MONITOR + 7-STEP INSTALLATION)
   Dùng chung 1 mô hình 3D & 1 nguồn dữ liệu với Bản vẽ 2D, Biểu đồ và Mô phỏng.
   Chạy hoàn toàn ngoại tuyến (Offline-ready).
   ========================================================================== */
(function () {
  'use strict';

  const PALETTE = {
    sky: '#a6d4fa',
    ocean: '#2b8bd6',
    puYellow: '#f5c420',
    probeBlue: '#1d4ed8',
    signalTeal: '#0d9488',
    powerRed: '#dc2626',
    gasPurple: '#6d28d9'
  };

  const INSTALL_STEPS = [
    {
      num: 1,
      title: 'Khảo sát',
      cam: { pos: [6.8, 3.65, 8.6], target: [-0.25, 1.75, -0.35] },
      notes: [
        'Đo kích thước 2 hầm composite, vị trí buồng lái và tuyến đi dây.',
        'Kiểm tra nguồn 12/24 V khi tàu neo tại bến, hầm khô ráo.'
      ]
    },
    {
      num: 2,
      title: 'Lắp đầu dò S1–S6',
      cam: { pos: [1.85, 2.85, 8.4], target: [1.7, 1.2, -0.15] },
      notes: [
        'S1–S5 gắn sát vách/hố thu bằng giá đỡ có nắp che, không dựng cọc giữa sàn.',
        'S3 gắn vách sau chính giữa Hầm 1; S6 gắn mặt dưới nắp Hầm 2 (bên trong hầm).'
      ]
    },
    {
      num: 3,
      title: 'Đi dây cáp RS485',
      cam: { pos: [-0.35, 3.3, 7.6], target: [-0.65, 1.85, -0.8] },
      notes: [
        'Cáp RS485 (xanh ngọc) đi sát thành hầm, qua miệng hầm vào ống bảo vệ có kẹp trên boong.',
        'Đi tách riêng với dây nguồn đỏ, vào đầu cáp bên phải đáy tủ IP65.'
      ]
    },
    {
      num: 4,
      title: 'Lắp tủ IP65 buồng lái',
      cam: { pos: [-4.95, 3.05, 3.85], target: [-4.95, 2.95, -1.05] },
      notes: [
        'Màn hình nhiệt độ gắn mặt ngoài cửa tủ; mở tủ thấy rõ cả màn hình và 5 linh kiện bên trong.',
        'Bấm trực tiếp vào màn hình trên tủ để phóng to bảng 2D trên máy chiếu.'
      ]
    },
    {
      num: 5,
      title: 'Đấu nguồn 12/24 V',
      cam: { pos: [-6.6, 2.75, 5.8], target: [-4.85, 2.02, -0.85] },
      notes: [
        'Thợ điện đấu dây nguồn đỏ từ ắc quy 12/24 V qua cầu chì & công tắc vào đáy trái tủ IP65.',
        'Đi trong ống kẹp riêng biệt, không bắt chéo với cáp tín hiệu RS485.'
      ]
    },
    {
      num: 6,
      title: 'Chạy thử tại bến',
      cam: { pos: [6.5, 3.45, 8.2], target: [-0.45, 1.85, -0.35] },
      notes: [
        'Chấm tín hiệu chạy liên tục từ đầu dò S1–S6 qua ống cáp RS485 về ESP32.',
        'Kiểm tra màn hình nhiệt độ, đèn trạng thái, ghi thẻ SD và gửi thử 4G tại bến.'
      ]
    }
  ];

  // Unified 3D state
  const u3d = {
    inited: false,
    mode: 'monitor', // 'monitor' | 'install'
    installStep: 0,
    installPlaying: true,
    stepAnimT: 0,
    cutaway: true,
    hatchesOpen: false,
    showLabels: true,
    iceVisible: true,
    doorOpen: false,
    activePreset: 'iso',

    scene: null,
    camera: null,
    renderer: null,
    controls: null,
    camLerp: null,
    rafId: null,
    clock: null,

    // Interactive & animated refs
    frontBulwark: null,
    holdFrontCutaway: null,
    cabFrontGlass: null,
    hatch1Lid: null,
    hatch2Lid: null,
    iceGroup: null,
    cabDoor: null,
    cabPos: new THREE.Vector3(-4.15, 3.02, -1.14),
    lcdScreen: null,
    screenCanvas: null,
    screenTex: null,
    beacon: null,

    grpStep1: null,
    grpStep2: null,
    grpStep3: null,
    grpStep4: null,
    grpStep5: null,
    grpStep6: null,
    grpStep7: null,
    lblPuWall: null,
    lblEngWall: null,
    stepLabels: [[], [], [], [], [], [], []],
    monitorLabels: {}, // sensorId -> { sprite, canvas, ctx, tex }
    sensorMeshes: {},  // sensorId -> { probe, collar, led, hitBox, mount }
    mqUnit: null,
    rs485Geo: null,
    rs485Curve: null,
    pwrGeo: null,
    signalDots: [],
    waveRing: null,
    raycaster: new THREE.Raycaster(),
    pointerDown: new THREE.Vector2()
  };

  /* ==================== SHARED DATA SOURCE HELPER ==================== */
  function readUnifiedTelemetry() {
    const v = typeof window.getSelectedVoyage === 'function' ? window.getSelectedVoyage() : null;
    const sim = window.TunaHoldSim || null;
    const simState = sim ? sim.getState() : { scenario: 'normal', thresholdTemp: 2.0, exceedMinutes: 0 };
    const latest = (v && v.readings && v.readings.length) ? v.readings[v.readings.length - 1] : null;

    const minTemp = v ? v.minTemp : -1.5;
    const maxTemp = v ? v.maxTemp : -0.5;
    const threshold = simState.thresholdTemp || 2.0;

    const temps = {};
    const lostMap = {};
    const sensorIds = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];

    sensorIds.forEach(id => {
      const aff = sim ? sim.isSensorAffected(id) : { lost: false };
      if (aff.lost) {
        lostMap[id] = aff.code || 'Mất kết nối';
      } else {
        let val = latest && latest.temps ? Number(latest.temps[id]) : -1.0;
        if (sim && typeof sim.getSimulatedSensorTemp === 'function' && v) {
          const simVal = sim.getSimulatedSensorTemp(v, id);
          if (simVal !== null && !isNaN(simVal)) val = Number(simVal);
        }
        temps[id] = val;
      }
    });

    const gasAff = sim ? sim.isSensorAffected('G1') : { lost: false };
    const nh3Raw = latest && typeof window.getReadingNh3 === 'function' ? window.getReadingNh3(latest) : 8.4;
    let nh3Status = 'ok'; // ok | warn | lost
    let nh3Label = 'Ổn định (thử nghiệm)';
    if (gasAff.lost) {
      nh3Status = 'lost';
      nh3Label = 'Mất kết nối';
    } else if (nh3Raw >= 25 || simState.scenario === 's4_hot') {
      nh3Status = 'warn';
      nh3Label = 'Đang tăng (thử nghiệm)';
    }

    // Check overheat against BOTH voyage SOP maxTemp and live demo threshold / liveAlarmState
    const liveRed = (typeof window.liveAlarmState !== 'undefined' && window.liveAlarmState.active);
    const overMap = {};
    sensorIds.forEach(id => {
      if (!lostMap[id]) {
        const val = temps[id];
        if (val > maxTemp + 1e-6 || val > threshold) {
          overMap[id] = true;
        }
      }
    });

    const anyOver = Object.keys(overMap).length > 0 || liveRed;
    const anyLost = Object.keys(lostMap).length > 0 || gasAff.lost;

    let statusLevel = 'green';
    let statusText = 'Bình thường';
    if (anyOver) {
      statusLevel = 'red';
      statusText = 'Vượt ngưỡng';
    } else if (anyLost) {
      statusLevel = 'yellow';
      statusText = 'Mất tín hiệu';
    }

    const validVals = sensorIds.filter(id => !lostMap[id]).map(id => temps[id]);
    const avgTemp = validVals.length ? (validVals.reduce((a, b) => a + b, 0) / validVals.length) : null;

    return { v, latest, minTemp, maxTemp, threshold, temps, lostMap, overMap, gasAff, nh3Status, nh3Label, statusLevel, statusText, avgTemp };
  }

  /* ==================== BILLBOARD & MODULE CANVAS FACTORIES ==================== */
  function drawPillOnCanvas(canvas, text, bg, border, fg) {
    const tmp = canvas.getContext('2d');
    tmp.font = '600 28px Roboto, Segoe UI, Arial, sans-serif';
    const tw = Math.ceil(tmp.measureText(text).width);
    const w = Math.max(240, tw + 52);
    if (canvas.width !== w || canvas.height !== 74) {
      canvas.width = w;
      canvas.height = 74;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, 62, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.font = '600 28px Roboto, Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, 38);
  }

  function makeBillboardLabel(text, bg = '#ffffff', border = '#1d4ed8', fg = '#0f172a', scale = 1.32) {
    const c = document.createElement('canvas');
    drawPillOnCanvas(c, text, bg, border, fg);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    const h = 0.29 * (scale / 1.32);
    sp.scale.set(h * (c.width / c.height), h, 1);
    sp.renderOrder = 30;
    sp.userData.canvas = c;
    sp.userData.tex = tex;
    sp.userData.baseH = h;
    return sp;
  }

  function updateBillboardLabel(sp, text, bg, border, fg) {
    if (!sp || !sp.userData.canvas) return;
    drawPillOnCanvas(sp.userData.canvas, text, bg, border, fg);
    sp.userData.tex.needsUpdate = true;
    const h = sp.userData.baseH || 0.29;
    sp.scale.set(h * (sp.userData.canvas.width / sp.userData.canvas.height), h, 1);
  }

  function makeLabeledModule(w, h, d, bgColor, title, subtitle) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 176;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 36px Roboto, Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 128, subtitle ? 72 : 88);
    if (subtitle) {
      ctx.font = '400 22px Roboto, Segoe UI, Arial, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(subtitle, 128, 122);
    }
    const frontTex = new THREE.CanvasTexture(c);
    const sideMat = new THREE.MeshStandardMaterial({ color: bgColor, roughness: 0.42 });
    const frontMat = new THREE.MeshBasicMaterial({ map: frontTex });
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [sideMat, sideMat, sideMat, sideMat, frontMat, sideMat]);
  }

  /* ==================== CABINET 3D DISPLAY SCREEN + 2D MODAL ==================== */
  function drawCabinetScreenAndModal() {
    if (!u3d.screenCanvas) return;
    const data = readUnifiedTelemetry();
    const ctx = u3d.screenCanvas.getContext('2d');
    const W = u3d.screenCanvas.width;
    const H = u3d.screenCanvas.height;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // Top Header
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, W, 74);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 73, W, 2);

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 26px Roboto, Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('TunaHold Care', 22, 37);

    // "Dữ liệu mô phỏng" badge
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(236, 17, 218, 40, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#334155';
    ctx.font = '600 20px Roboto, Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Dữ liệu mô phỏng', 345, 38);

    // Status LED (Green / Yellow / Red)
    const ledColor = data.statusLevel === 'red' ? '#dc2626' : data.statusLevel === 'yellow' ? '#d97706' : '#16a34a';
    ctx.fillStyle = ledColor;
    ctx.beginPath();
    ctx.arc(496, 37, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 22px Roboto, Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(data.statusText, 522, 38);

    // 6 Sensor Boxes S1–S6
    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    const names = ['Vách mũi', 'Đáy hầm', 'Giữa hầm 1', 'Vách máy', 'Hố thu', 'Dưới nắp 2'];
    const boxW = 228, boxH = 148, gapX = 18, gapY = 16, startX = 24, startY = 92;

    ids.forEach((id, idx) => {
      const x = startX + (idx % 3) * (boxW + gapX);
      const y = startY + Math.floor(idx / 3) * (boxH + gapY);
      const isLost = !!data.lostMap[id];
      const isOver = !!data.overMap[id];

      ctx.fillStyle = isOver ? '#fee2e2' : isLost ? '#fef3c7' : '#f8fafc';
      ctx.strokeStyle = isOver ? '#dc2626' : isLost ? '#d97706' : '#94a3b8';
      ctx.lineWidth = isOver || isLost ? 4 : 2.5;
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, boxH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isOver ? '#991b1b' : '#334155';
      ctx.font = '600 21px Roboto, Segoe UI, Arial, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${id} ${names[idx]}`, x + 14, y + 30);

      ctx.textAlign = 'center';
      if (isLost) {
        ctx.fillStyle = '#b45309';
        ctx.font = '600 27px Roboto, Segoe UI, Arial, sans-serif';
        ctx.fillText('Mất kết nối', x + boxW / 2, y + 96);
      } else {
        ctx.fillStyle = isOver ? '#b91c1c' : '#0f172a';
        ctx.font = '600 48px Roboto, Segoe UI, Arial, sans-serif';
        ctx.fillText(`${data.temps[id].toFixed(1)}°C`, x + boxW / 2, y + 98);
      }
    });

    // Bottom Summary Strip: Avg + Threshold (No NH3)
    const botY = 418;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, botY, W, H - botY);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, botY, W, 2);

    const avgText = data.avgTemp !== null ? `${data.avgTemp.toFixed(1)}°C` : 'Mất kết nối';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = '400 22px Roboto, Segoe UI, Arial, sans-serif';
    ctx.fillText('TB hầm:', 24, botY + 48);
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 32px Roboto, Segoe UI, Arial, sans-serif';
    ctx.fillText(avgText, 120, botY + 48);

    ctx.fillStyle = '#334155';
    ctx.font = '400 22px Roboto, Segoe UI, Arial, sans-serif';
    ctx.fillText('Ngưỡng:', 330, botY + 48);
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 26px Roboto, Segoe UI, Arial, sans-serif';
    ctx.fillText(`${data.minTemp.toFixed(1)} ~ ${data.maxTemp.toFixed(1)}°C`, 432, botY + 48);

    if (u3d.screenTex) u3d.screenTex.needsUpdate = true;
    if (u3d.beacon) u3d.beacon.material.color.set(ledColor);

    // Sync 2D Modal if present
    const modal = document.getElementById('screenModal2D');
    if (modal) {
      const ledEl = document.getElementById('m2dLed');
      const statusEl = document.getElementById('m2dStatus');
      if (ledEl) ledEl.style.backgroundColor = ledColor;
      if (statusEl) { statusEl.textContent = data.statusText; statusEl.style.color = ledColor; }
      const grid = document.getElementById('m2dGrid');
      if (grid) {
        grid.innerHTML = ids.map((id, idx) => {
          const isLost = !!data.lostMap[id];
          const isOver = !!data.overMap[id];
          const cls = isOver
            ? 'bg-rose-50 border-rose-600 text-rose-900'
            : isLost
              ? 'bg-amber-50 border-amber-600 text-amber-900'
              : 'bg-slate-50 border-slate-300 text-slate-900';
          return `
            <div class="p-3.5 rounded border-2 ${cls}">
              <div class="text-sm font-semibold">${id} ${names[idx]}</div>
              <div class="text-2xl font-semibold mt-1 tabular-nums">${isLost ? 'Mất kết nối' : data.temps[id].toFixed(1) + ' °C'}</div>
            </div>
          `;
        }).join('');
      }
      const avgEl = document.getElementById('m2dAvg');
      const nh3El = document.getElementById('m2dNh3');
      if (avgEl) avgEl.textContent = data.avgTemp !== null ? `${data.avgTemp.toFixed(1)} °C` : 'Mất kết nối';
      if (nh3El) nh3El.style.display = 'none';
    }
  }

  /* ==================== INIT UNIFIED 3D SCENE ==================== */
  function buildUnified3D() {
    const wrap = document.getElementById('vessel3dCanvasWrap');
    if (!wrap || typeof THREE === 'undefined' || typeof THREE.OrbitControls === 'undefined') return;
    if (u3d.inited) {
      resizeUnified3D();
      updateUnified3DSensors();
      return;
    }

    // Clear old 2D HTML label overlays so our crisp 3D billboard labels have zero duplicates
    const oldLbls = document.getElementById('vessel3dLabels');
    const oldLdrs = document.getElementById('vessel3dLeaderSvg');
    if (oldLbls) oldLbls.innerHTML = '';
    if (oldLdrs) oldLdrs.innerHTML = '';

    const w = Math.max(280, wrap.clientWidth || 720);
    const h = Math.max(320, wrap.clientHeight || 480);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.sky);
    u3d.scene = scene;

    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 140);
    camera.position.set(6.8, 3.65, 8.6);
    u3d.camera = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.domElement.style.touchAction = 'none';
    wrap.innerHTML = '';
    wrap.appendChild(renderer.domElement);
    u3d.renderer = renderer;

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2.0;
    controls.maxDistance = 26;
    controls.target.set(-0.25, 1.75, -0.35);
    controls.addEventListener('start', () => { u3d.camLerp = null; });
    u3d.controls = controls;

    // Daylight lighting (zero black faces, zero fog)
    scene.add(new THREE.AmbientLight('#ffffff', 0.48));
    scene.add(new THREE.HemisphereLight('#e0f2fe', '#60a5fa', 0.52));
    const keyLight = new THREE.DirectionalLight('#ffffff', 0.9);
    keyLight.position.set(12, 18, 14);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight('#dbeafe', 0.36);
    rimLight.position.set(-12, 10, -14);
    scene.add(rimLight);

    // Ocean & Pier
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 110),
      new THREE.MeshStandardMaterial({ color: PALETTE.ocean, roughness: 0.42, metalness: 0.06 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.35;
    water.receiveShadow = true;
    scene.add(water);

    const pier = new THREE.Mesh(
      new THREE.BoxGeometry(24, 1.5, 3.8),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.85 })
    );
    pier.position.set(0, 0.35, -5.3);
    pier.receiveShadow = true;
    scene.add(pier);

    [-6.5, 0, 6.5].forEach(bx => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.42, 12), new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.45 }));
      b.position.set(bx, 1.31, -3.75);
      scene.add(b);
    });
    const ropeMat = new THREE.LineBasicMaterial({ color: '#78350f' });
    [
      [new THREE.Vector3(-6.2, 1.75, -1.75), new THREE.Vector3(-6.5, 1.38, -3.75)],
      [new THREE.Vector3(6.0, 1.85, -1.55), new THREE.Vector3(6.5, 1.38, -3.75)]
    ].forEach(pts => scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ropeMat)));

    // Vessel Group
    const vessel = new THREE.Group();
    scene.add(vessel);

    const matHullRed = new THREE.MeshStandardMaterial({ color: '#c83737', roughness: 0.55 });
    const matHullNavy = new THREE.MeshStandardMaterial({ color: '#1d5bbf', roughness: 0.5 });
    const matHullWhite = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.48 });
    const matDeckWood = new THREE.MeshStandardMaterial({ color: '#b38452', roughness: 0.78 });
    const matCabinGhost = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.48, transparent: true, opacity: 0.42 });
    const matGlassGhost = new THREE.MeshStandardMaterial({ color: '#60a5fa', roughness: 0.25, transparent: true, opacity: 0.3 });
    const matFrpOuter = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.48 });
    const matPuCore = new THREE.MeshStandardMaterial({ color: PALETTE.puYellow, roughness: 0.62 });
    const matFrpInner = new THREE.MeshStandardMaterial({ color: '#2f80c2', roughness: 0.38 });
    const matEngine = new THREE.MeshStandardMaterial({ color: '#5c6b7a', metalness: 0.32, roughness: 0.5 });
    const matInox316 = new THREE.MeshStandardMaterial({ color: '#f1f5f9', metalness: 0.65, roughness: 0.22 });
    const matBracket = new THREE.MeshStandardMaterial({ color: '#64748b', metalness: 0.55, roughness: 0.35 });
    const matHood = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.6, roughness: 0.28, side: THREE.DoubleSide });
    const matSignalTeal = new THREE.MeshStandardMaterial({ color: PALETTE.signalTeal, roughness: 0.35 });
    const matConduit = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.45, transparent: true, opacity: 0.58 });

    // Curved Hull
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-7.2, -1.55);
    hullShape.lineTo(4.0, -1.9);
    hullShape.quadraticCurveTo(7.4, -1.8, 9.6, 0);
    hullShape.quadraticCurveTo(7.4, 1.8, 4.0, 1.9);
    hullShape.lineTo(-7.2, 1.55);
    hullShape.quadraticCurveTo(-7.75, 0, -7.2, -1.55);

    const lowerHullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.82, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 2 });
    lowerHullGeo.rotateX(Math.PI / 2);
    const lowerHull = new THREE.Mesh(lowerHullGeo, matHullRed);
    lowerHull.position.y = 0.52;
    lowerHull.castShadow = true;
    lowerHull.receiveShadow = true;
    vessel.add(lowerHull);

    const midHullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.42, bevelEnabled: false });
    midHullGeo.rotateX(Math.PI / 2);
    const midHull = new THREE.Mesh(midHullGeo, matHullNavy);
    midHull.position.y = 0.94;
    vessel.add(midHull);

    const backBulwark = new THREE.Mesh(new THREE.BoxGeometry(13.4, 1.15, 0.18), matHullWhite);
    backBulwark.position.set(-0.3, 1.52, -1.82);
    vessel.add(backBulwark);

    // Cutaway Front Bulwark (transparent when cutaway=true, solid when cutaway=false)
    u3d.frontBulwark = new THREE.Mesh(
      new THREE.BoxGeometry(13.4, 1.15, 0.18),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.48, transparent: true, opacity: 0.0, depthWrite: false })
    );
    u3d.frontBulwark.position.set(-0.3, 1.52, 1.82);
    vessel.add(u3d.frontBulwark);

    const deckAft = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.14, 3.55), matDeckWood);
    deckAft.position.set(-4.2, 2.02, 0);
    deckAft.receiveShadow = true;
    vessel.add(deckAft);

    const deckFore = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 3.2), matDeckWood);
    deckFore.position.set(6.5, 2.02, 0);
    vessel.add(deckFore);

    // Wheelhouse (front +Z open; glass hidden when door open)
    const cabBackWall = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.85, 0.16), matHullWhite);
    cabBackWall.position.set(-4.55, 3.02, -1.38);
    vessel.add(cabBackWall);

    const cabSternWall = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.85, 2.85), matCabinGhost);
    cabSternWall.position.set(-6.9, 3.02, 0);
    vessel.add(cabSternWall);

    u3d.cabFrontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.85, 2.85), matGlassGhost);
    u3d.cabFrontGlass.position.set(-2.12, 3.02, 0);
    vessel.add(u3d.cabFrontGlass);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.14, 3.1), matHullNavy);
    cabRoof.position.set(-4.55, 4.0, 0);
    vessel.add(cabRoof);

    // Engine Room
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.9, 1.55), matEngine);
    engineBlock.position.set(-2.35, 1.1, -0.1);
    vessel.add(engineBlock);

    // ---- 3-LAYER COMPOSITE HOLD (Hầm 1 & Hầm 2 + 2 Separate Hatches matching 2D Blueprint!) ----
    const holdGroup = new THREE.Group();
    vessel.add(holdGroup);

    function addThreeLayerWall(x, y, z, w, h, d, axis) {
      const g = new THREE.Group();
      const tFrp = 0.055;
      if (axis === 'x') {
        const tPu = Math.max(0.08, w - tFrp * 2);
        const m1 = new THREE.Mesh(new THREE.BoxGeometry(tFrp, h, d), matFrpOuter); m1.position.set(x - (tPu + tFrp) / 2, y, z);
        const m2 = new THREE.Mesh(new THREE.BoxGeometry(tPu, h, d), matPuCore);   m2.position.set(x, y, z);
        const m3 = new THREE.Mesh(new THREE.BoxGeometry(tFrp, h, d), matFrpInner); m3.position.set(x + (tPu + tFrp) / 2, y, z);
        g.add(m1, m2, m3);
      } else if (axis === 'z') {
        const tPu = Math.max(0.08, d - tFrp * 2);
        const m1 = new THREE.Mesh(new THREE.BoxGeometry(w, h, tFrp), matFrpOuter); m1.position.set(x, y, z - (tPu + tFrp) / 2);
        const m2 = new THREE.Mesh(new THREE.BoxGeometry(w, h, tPu), matPuCore);   m2.position.set(x, y, z);
        const m3 = new THREE.Mesh(new THREE.BoxGeometry(w, h, tFrp), matFrpInner); m3.position.set(x, y, z + (tPu + tFrp) / 2);
        g.add(m1, m2, m3);
      } else {
        const tPu = Math.max(0.08, h - tFrp * 2);
        const m1 = new THREE.Mesh(new THREE.BoxGeometry(w, tFrp, d), matFrpOuter); m1.position.set(x, y - (tPu + tFrp) / 2, z);
        const m2 = new THREE.Mesh(new THREE.BoxGeometry(w, tPu, d), matPuCore);   m2.position.set(x, y, z);
        const m3 = new THREE.Mesh(new THREE.BoxGeometry(w, tFrp, d), matFrpInner); m3.position.set(x, y + (tPu + tFrp) / 2, z);
        g.add(m1, m2, m3);
      }
      holdGroup.add(g);
    }

    addThreeLayerWall(-0.85, 1.24, -0.05, 0.28, 1.56, 3.1, 'x');
    addThreeLayerWall(4.75, 1.24, -0.05, 0.26, 1.56, 3.1, 'x');
    addThreeLayerWall(1.95, 1.24, -1.52, 5.6, 1.56, 0.26, 'z');
    addThreeLayerWall(1.95, 0.56, -0.05, 5.6, 0.22, 3.1, 'y');

    u3d.holdFrontCutaway = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 1.5, 0.16),
      new THREE.MeshStandardMaterial({ color: PALETTE.puYellow, transparent: true, opacity: 0.0, depthWrite: false })
    );
    u3d.holdFrontCutaway.position.set(1.95, 1.24, 1.52);
    holdGroup.add(u3d.holdFrontCutaway);

    const midDivider = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 1.32, 2.75),
      new THREE.MeshStandardMaterial({ color: '#93c5fd', roughness: 0.42, transparent: true, opacity: 0.6 })
    );
    midDivider.position.set(2.0, 1.32, -0.08);
    holdGroup.add(midDivider);

    const roofBack = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.14, 1.15), matFrpOuter);
    roofBack.position.set(1.95, 2.02, -1.02);
    holdGroup.add(roofBack);

    // 2 Separate Raised Hatches matching 2D Blueprint (Hầm cá 1 @ x=0.65, Hầm cá 2 @ x=3.35)
    function makeHingedHatch(xPos) {
      const hg = new THREE.Group();
      hg.position.set(xPos, 2.1, -0.95);
      const coaming = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.16, 1.15), new THREE.MeshStandardMaterial({ color: '#3b82f6', roughness: 0.45 }));
      coaming.position.set(0, 0.04, 0.52);
      hg.add(coaming);
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.12, 0);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.09, 1.2), new THREE.MeshStandardMaterial({ color: '#60a5fa', roughness: 0.38 }));
      lid.position.set(0, 0.04, 0.52);
      lidPivot.add(lid);
      hg.add(lidPivot);
      holdGroup.add(hg);
      return lidPivot;
    }
    u3d.hatch1Lid = makeHingedHatch(0.65);
    u3d.hatch2Lid = makeHingedHatch(3.35);

    const bilgeSump = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.14, 0.72), new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.6 }));
    bilgeSump.position.set(1.15, 0.71, 0.45);
    holdGroup.add(bilgeSump);

    // Crushed Ice (toggleable) + Tuna Fish
    const iceGroup = new THREE.Group();
    holdGroup.add(iceGroup);
    u3d.iceGroup = iceGroup;

    const iceMat = new THREE.MeshStandardMaterial({ color: '#f1f7fc', roughness: 0.42 });
    const iceChunkMat = new THREE.MeshStandardMaterial({ color: '#e0f2fe', roughness: 0.3, metalness: 0.05 });
    const iceBed1 = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.3, 2.48), iceMat); iceBed1.position.set(0.55, 0.82, -0.08); iceGroup.add(iceBed1);
    const iceBed2 = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.36, 2.48), iceMat); iceBed2.position.set(3.38, 0.85, -0.08); iceGroup.add(iceBed2);

    [
      [-0.35, 1.0, -0.65, 0.42], [0.15, 1.02, -0.82, 0.46], [0.95, 1.0, -0.75, 0.44], [1.45, 0.99, -0.55, 0.4],
      [-0.25, 0.98, 0.55, 0.42], [0.35, 1.03, 0.62, 0.44], [2.45, 1.04, -0.72, 0.45], [3.1, 1.07, -0.78, 0.48],
      [3.95, 1.05, -0.65, 0.44], [2.52, 1.04, 0.68, 0.44], [3.35, 1.08, 0.72, 0.46], [4.05, 1.05, 0.62, 0.42]
    ].forEach(([x, y, z, r]) => {
      const m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), iceMat);
      m.scale.set(1.25, 0.48, 1.15);
      m.position.set(x, y, z);
      iceGroup.add(m);
    });
    const flakeGeo = new THREE.OctahedronGeometry(0.13, 0);
    for (let i = 0; i < 32; i++) {
      const isH2 = i >= 16;
      const flake = new THREE.Mesh(flakeGeo, i % 2 === 0 ? iceChunkMat : iceMat);
      flake.position.set(isH2 ? (2.35 + ((i * 37) % 200) / 100) : (-0.4 + ((i * 43) % 200) / 100), isH2 ? 1.14 : 1.08, -0.95 + (((i * 71) % 180) / 100));
      flake.rotation.set(i * 0.6, i * 1.1, i * 0.4);
      flake.scale.set(1.2, 0.65, 1.0);
      iceGroup.add(flake);
    }

    function addTuna(x, y, z, rotY) {
      const tg = new THREE.Group(); tg.position.set(x, y, z); tg.rotation.y = rotY;
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshStandardMaterial({ color: '#6b93b8', metalness: 0.25, roughness: 0.35 }));
      body.scale.set(3.1, 0.85, 0.68); tg.add(body);
      const belly = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 10), new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.4 }));
      belly.scale.set(2.7, 0.55, 0.62); belly.position.y = -0.06; tg.add(belly);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.34, 3), new THREE.MeshStandardMaterial({ color: '#4f7396', roughness: 0.45 }));
      tail.rotation.z = -Math.PI / 2; tail.scale.set(1, 1, 0.28); tail.position.x = -0.76; tg.add(tail);
      holdGroup.add(tg);
    }
    addTuna(0.55, 0.99, -0.45, 0.08);
    addTuna(0.45, 0.99, 0.22, -0.06);
    addTuna(3.4, 1.06, -0.35, 0.12);
    addTuna(3.35, 1.06, 0.38, -0.1);

    function addInstallLabel(stepIdx, parent, text, pos, border = '#1d4ed8', scale = 1.32) {
      const sp = makeBillboardLabel(text, '#ffffff', border, '#0f172a', scale);
      sp.position.set(...pos);
      parent.add(sp);
      u3d.stepLabels[stepIdx].push(sp);
      return sp;
    }

    u3d.lblPuWall = makeBillboardLabel('Vách 3 lớp: Composite – PU – Composite', '#ffffff', '#64748b', '#0f172a', 1.28);
    u3d.lblPuWall.position.set(1.95, 0.16, 1.65);
    holdGroup.add(u3d.lblPuWall);

    u3d.lblEngWall = makeBillboardLabel('Vách buồng máy', '#ffffff', '#64748b', '#0f172a', 1.22);
    u3d.lblEngWall.position.set(-1.35, 1.72, 0.75);
    holdGroup.add(u3d.lblEngWall);

    // ---- STEP 1 GROUP ----
    u3d.grpStep1 = new THREE.Group();
    u3d.grpStep1.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(-0.9, 0.45, -1.62), new THREE.Vector3(4.85, 2.25, 1.55)), 0x1d4ed8));
    addInstallLabel(0, u3d.grpStep1, 'Hầm composite (3 lớp)', [2.0, 2.75, 0], '#1d4ed8', 1.32);
    addInstallLabel(0, u3d.grpStep1, 'Buồng lái (tủ IP65)', [-4.15, 4.28, 0], '#1d4ed8', 1.32);
    addInstallLabel(0, u3d.grpStep1, 'Tàu neo tại bến', [-0.4, 1.85, -3.9], '#475569', 1.28);
    vessel.add(u3d.grpStep1);

    // ---- STEP 2 GROUP: S1–S5 WALL-MOUNTED WITH PROTECTIVE HOOD (S3 ON BACK WALL CENTER OF HOLD 1); S6 UNDER HATCH 2 INSIDE HOLD! ----
    u3d.grpStep2 = new THREE.Group();
    vessel.add(u3d.grpStep2);

    const PROBE_SPECS = [
      { id: 'S1', name: 'S1 Vách mũi',       pos: [4.56, 1.46, -0.35], mount: 'wallX-', labelOff: [-0.35, 0.56, 0] },
      { id: 'S2', name: 'S2 Đáy hầm',        pos: [3.45, 0.94, -1.32], mount: 'wallZ+', labelOff: [0.22, 0.54, 0.25] },
      { id: 'S3', name: 'S3 Giữa hầm 1',     pos: [0.65, 1.38, -1.32], mount: 'wallZ+', labelOff: [0.0, 0.56, 0.22] },
      { id: 'S4', name: 'S4 Vách máy',       pos: [-0.64, 1.46, 0.22], mount: 'wallX+', labelOff: [0.35, 0.58, 0] },
      { id: 'S5', name: 'S5 Hố thu nước',    pos: [1.46, 0.88,  0.55], mount: 'wallX-', labelOff: [0.35, 0.42, 0.2] },
      { id: 'S6', name: 'S6 Dưới nắp Hầm 2', pos: [3.35, 2.02, -0.45], mount: 'ceiling', labelOff: [0.1, 0.58, 0.2] }
    ];

    PROBE_SPECS.forEach(p => {
      const slot = new THREE.Group();
      slot.position.set(...p.pos);

      // Fixed wall/ceiling bracket + stainless protective hood
      const mountGroup = new THREE.Group();
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.32, 0.26), matBracket);
      const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.26), matHood);
      const hoodS1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.03), matHood);
      const hoodS2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.03), matHood);
      if (p.mount === 'wallX-') {
        plate.position.set(0.04, 0, 0); hoodTop.position.set(-0.08, 0.16, 0); hoodS1.position.set(-0.07, 0.04, 0.12); hoodS2.position.set(-0.07, 0.04, -0.12);
      } else if (p.mount === 'wallX+') {
        plate.position.set(-0.04, 0, 0); hoodTop.position.set(0.08, 0.16, 0); hoodS1.position.set(0.07, 0.04, 0.12); hoodS2.position.set(0.07, 0.04, -0.12);
      } else if (p.mount === 'wallZ+') {
        plate.rotation.y = Math.PI / 2; plate.position.set(0, 0, -0.04);
        hoodTop.rotation.y = Math.PI / 2; hoodTop.position.set(0, 0.16, 0.08);
        hoodS1.rotation.y = Math.PI / 2; hoodS1.position.set(0.12, 0.04, 0.07);
        hoodS2.rotation.y = Math.PI / 2; hoodS2.position.set(-0.12, 0.04, 0.07);
      } else {
        plate.rotation.z = Math.PI / 2; plate.position.set(0, 0.07, 0);
        hoodTop.position.set(0, 0.04, 0); hoodS1.position.set(0, -0.08, 0.12); hoodS2.position.set(0, -0.08, -0.12);
      }
      mountGroup.add(plate, hoodTop, hoodS1, hoodS2);
      slot.add(mountGroup);

      const probe = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.28, 14), matInox316);
      const collarMat = new THREE.MeshStandardMaterial({ color: PALETTE.probeBlue, roughness: 0.35 });
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.09, 14), collarMat);
      const ledMat = new THREE.MeshBasicMaterial({ color: '#1d4ed8' });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 12), ledMat);

      if (p.mount === 'ceiling') { rod.position.y = -0.14; collar.position.y = -0.02; led.position.y = -0.28; }
      else { rod.position.y = -0.04; collar.position.y = 0.09; led.position.y = 0.15; }
      probe.add(rod, collar, led);

      // Generous invisible hit sphere for easy clicking in Monitor Mode
      const hitBox = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), new THREE.MeshBasicMaterial({ visible: false }));
      hitBox.userData.sensorId = p.id;
      probe.add(hitBox);

      // Live billboard label (updated with live °C in Monitor mode, or location name in Install mode!)
      const monLbl = makeBillboardLabel(p.name, '#ffffff', '#1d4ed8', '#0f172a', 1.24);
      monLbl.position.set(...p.labelOff);
      probe.add(monLbl);
      u3d.monitorLabels[p.id] = monLbl;

      slot.add(probe);
      u3d.grpStep2.add(slot);
      u3d.sensorMeshes[p.id] = { probe, collar, led, hitBox, mount: p.mount, baseName: p.name };
    });

    // ---- STEP 3 GROUP REMOVED (MQ-137 omitted) ----
    u3d.grpStep3 = new THREE.Group();
    u3d.grpStep3.visible = false;
    vessel.add(u3d.grpStep3);

    // ---- STEP 4 GROUP: RS485 IN CLAMPED DECK CONDUIT -> BOTTOM-RIGHT GLAND ----
    u3d.grpStep4 = new THREE.Group();
    vessel.add(u3d.grpStep4);

    const rs485Curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(4.56, 1.66, -1.34),
      new THREE.Vector3(3.45, 1.66, -1.34),
      new THREE.Vector3(1.46, 1.66, -1.34),
      new THREE.Vector3(0.65, 1.66, -1.34),
      new THREE.Vector3(-0.64, 1.66, -1.34),
      new THREE.Vector3(-0.64, 2.13, -1.32),
      new THREE.Vector3(-0.85, 2.13, -1.28),
      new THREE.Vector3(-2.45, 2.13, -1.22),
      new THREE.Vector3(-3.92, 2.13, -1.16),
      new THREE.Vector3(-3.92, 2.48, -1.16)
    ], false, 'catmullrom', 0.05);
    u3d.rs485Curve = rs485Curve;
    u3d.rs485Geo = new THREE.TubeGeometry(rs485Curve, 110, 0.046, 10, false);
    u3d.grpStep4.add(new THREE.Mesh(u3d.rs485Geo, matSignalTeal));

    // Dây nhánh RS485 đi sát vách nối từng đầu dò S1–S6 vào trục chính (không lơ lửng)
    const matTee = new THREE.MeshStandardMaterial({ color: '#0f766e', roughness: 0.45 });
    const rs485Branches = [
      // S1 (vách mũi Hầm 2)
      [[4.56, 1.46, -0.35], [4.56, 1.66, -0.35], [4.56, 1.66, -1.34]],
      // S2 (đáy Hầm 2, sát vách sau)
      [[3.45, 0.94, -1.32], [3.45, 1.66, -1.34]],
      // S3 (giữa Hầm 1, sát vách sau)
      [[0.65, 1.38, -1.32], [0.65, 1.66, -1.34]],
      // S4 (vách giáp buồng máy)
      [[-0.64, 1.46, 0.22], [-0.64, 1.66, 0.22], [-0.64, 1.66, -1.34]],
      // S5 (hố thu nước, đi sát vách ngăn giữa)
      [[1.46, 0.88, 0.55], [1.46, 1.66, 0.55], [1.46, 1.66, -1.34]],
      // S6 (mặt dưới nắp Hầm 2, đi sát trần về vách sau)
      [[3.35, 2.02, -0.45], [3.35, 2.02, -1.34], [3.35, 1.66, -1.34]]
    ];
    rs485Branches.forEach(pts => {
      const vecs = pts.map(p => new THREE.Vector3(...p));
      const bCurve = new THREE.CatmullRomCurve3(vecs, false, 'catmullrom', 0.04);
      u3d.grpStep4.add(new THREE.Mesh(new THREE.TubeGeometry(bCurve, 24, 0.026, 8, false), matSignalTeal));
      const tap = vecs[vecs.length - 1];
      const tee = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), matTee);
      tee.position.copy(tap);
      u3d.grpStep4.add(tee);
    });

    const deckConduitCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.98, 2.13, -1.28),
      new THREE.Vector3(-2.45, 2.13, -1.22),
      new THREE.Vector3(-3.84, 2.13, -1.16)
    ]);
    u3d.grpStep4.add(new THREE.Mesh(new THREE.TubeGeometry(deckConduitCurve, 32, 0.082, 12, false), matConduit));
    [-1.35, -1.95, -2.55, -3.15, -3.65].forEach(cx => {
      const t = Math.max(0, Math.min(1, (cx - (-0.98)) / (-3.84 - (-0.98))));
      const pt = deckConduitCurve.getPointAt(t);
      const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.022, 8, 14, Math.PI), matBracket);
      clamp.position.set(pt.x, pt.y - 0.01, pt.z); clamp.rotation.y = Math.PI / 2;
      u3d.grpStep4.add(clamp);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.025, 0.26), matBracket);
      foot.position.set(pt.x, 2.10, pt.z);
      u3d.grpStep4.add(foot);
    });

    const puSeal = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.32, 16), new THREE.MeshStandardMaterial({ color: PALETTE.puYellow, roughness: 0.5 }));
    puSeal.rotation.z = Math.PI / 2; puSeal.position.set(-0.85, 2.13, -1.28); u3d.grpStep4.add(puSeal);
    const glandDeck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.44, 6), matInox316);
    glandDeck.rotation.z = Math.PI / 2; glandDeck.position.set(-0.85, 2.13, -1.28); u3d.grpStep4.add(glandDeck);

    addInstallLabel(2, u3d.grpStep4, 'Cáp RS485 sát thành hầm', [1.85, 1.68, -1.34], PALETTE.signalTeal, 1.28);
    addInstallLabel(2, u3d.grpStep4, 'Ốc siết cáp · Trám PU', [-0.85, 2.68, -1.28], '#b45309', 1.28);
    addInstallLabel(2, u3d.grpStep4, 'Ống bảo vệ có kẹp trên boong', [-2.6, 2.62, -1.2], PALETTE.signalTeal, 1.26);

    // ---- STEP 5 GROUP: IP65 CABINET WITH LIVE OUTER DISPLAY SCREEN & 5 LABELED MODULES ----
    u3d.grpStep5 = new THREE.Group();
    vessel.add(u3d.grpStep5);

    const cp = u3d.cabPos;
    const matCabShell = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.42 });
    const cabBack = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.12, 0.08), new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.55 }));
    cabBack.position.set(cp.x, cp.y, cp.z - 0.18); u3d.grpStep5.add(cabBack);
    const cabTop = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.07, 0.44), matCabShell); cabTop.position.set(cp.x, cp.y + 0.56, cp.z); u3d.grpStep5.add(cabTop);
    const cabBot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.07, 0.44), matCabShell); cabBot.position.set(cp.x, cp.y - 0.56, cp.z); u3d.grpStep5.add(cabBot);
    const cabLeft = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.12, 0.44), matCabShell); cabLeft.position.set(cp.x - 0.78, cp.y, cp.z); u3d.grpStep5.add(cabLeft);
    const cabRight = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.12, 0.44), matCabShell); cabRight.position.set(cp.x + 0.78, cp.y, cp.z); u3d.grpStep5.add(cabRight);

    const mEsp = makeLabeledModule(0.42, 0.34, 0.08, '#16a34a', 'ESP32', 'Xử lý'); mEsp.position.set(cp.x - 0.48, cp.y + 0.24, cp.z - 0.08); u3d.grpStep5.add(mEsp);
    const mRs = makeLabeledModule(0.42, 0.34, 0.08, '#0d9488', 'RS485', 'Mạch chuyển'); mRs.position.set(cp.x, cp.y + 0.24, cp.z - 0.08); u3d.grpStep5.add(mRs);
    const mSd = makeLabeledModule(0.42, 0.34, 0.08, '#475569', 'Thẻ SD', 'Lưu trữ'); mSd.position.set(cp.x + 0.48, cp.y + 0.24, cp.z - 0.08); u3d.grpStep5.add(mSd);
    const mPin = makeLabeledModule(0.58, 0.32, 0.09, '#d97706', 'Pin', 'Dự phòng'); mPin.position.set(cp.x - 0.36, cp.y - 0.22, cp.z - 0.08); u3d.grpStep5.add(mPin);
    const m4g = makeLabeledModule(0.64, 0.32, 0.08, '#6d28d9', 'Module 4G', 'Gửi khi có sóng'); m4g.position.set(cp.x + 0.35, cp.y - 0.22, cp.z - 0.08); u3d.grpStep5.add(m4g);

    const ant4g = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 1.35, 10), new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.5 }));
    ant4g.position.set(cp.x + 0.48, cp.y + 1.2, cp.z); u3d.grpStep5.add(ant4g);
    u3d.beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.2, 14), new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.35 }));
    u3d.beacon.position.set(cp.x - 0.46, cp.y + 0.68, cp.z); u3d.grpStep5.add(u3d.beacon);

    const gL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.16, 8), matInox316); gL.position.set(-4.38, cp.y - 0.6, -1.16); u3d.grpStep5.add(gL);
    const gR = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.16, 8), matInox316); gR.position.set(-3.92, cp.y - 0.6, -1.16); u3d.grpStep5.add(gR);

    u3d.cabDoor = new THREE.Group();
    u3d.cabDoor.position.set(cp.x, cp.y, cp.z + 0.22);
    u3d.cabDoor.add(new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.12, 0.06), new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.42 })));
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.46, 1.02, 0.02), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5 }));
    bezel.position.set(0, 0, 0.025); u3d.cabDoor.add(bezel);

    u3d.screenCanvas = document.createElement('canvas');
    u3d.screenCanvas.width = 768;
    u3d.screenCanvas.height = 512;
    u3d.screenTex = new THREE.CanvasTexture(u3d.screenCanvas);
    u3d.screenTex.minFilter = THREE.LinearFilter;
    u3d.lcdScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.98), new THREE.MeshBasicMaterial({ map: u3d.screenTex }));
    u3d.lcdScreen.position.set(0, 0, 0.036);
    u3d.lcdScreen.userData.isCabinetScreen = true;
    u3d.cabDoor.add(u3d.lcdScreen);
    u3d.grpStep5.add(u3d.cabDoor);

    addInstallLabel(3, u3d.grpStep5, 'Đầu cáp vào từ đáy tủ', [cp.x, cp.y - 0.94, cp.z + 0.05], '#0d9488', 1.15);

    // ---- STEP 6 GROUP: RED 12/24V POWER CABLE ON LEFT -> BOTTOM-LEFT GLAND (ZERO CROSSING!) ----
    u3d.grpStep6 = new THREE.Group();
    vessel.add(u3d.grpStep6);

    const battery = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.62, 0.62), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5 }));
    battery.position.set(-5.75, 1.12, -0.95); u3d.grpStep6.add(battery);
    const fuseBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.18), new THREE.MeshStandardMaterial({ color: PALETTE.powerRed, roughness: 0.4 }));
    fuseBox.position.set(-5.4, 2.42, -1.24); u3d.grpStep6.add(fuseBox);

    const pwrCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.4, 1.44, -0.95),
      new THREE.Vector3(-5.4, 2.42, -1.22),
      new THREE.Vector3(-5.15, 2.13, -1.18),
      new THREE.Vector3(-4.38, 2.13, -1.16),
      new THREE.Vector3(-4.38, 2.48, -1.16)
    ], false, 'catmullrom', 0.06);
    u3d.pwrGeo = new THREE.TubeGeometry(pwrCurve, 48, 0.048, 8, false);
    u3d.grpStep6.add(new THREE.Mesh(u3d.pwrGeo, new THREE.MeshStandardMaterial({ color: PALETTE.powerRed, roughness: 0.35 })));

    const pwrCond = new THREE.CatmullRomCurve3([new THREE.Vector3(-5.12, 2.13, -1.18), new THREE.Vector3(-4.46, 2.13, -1.16)]);
    u3d.grpStep6.add(new THREE.Mesh(new THREE.TubeGeometry(pwrCond, 16, 0.075, 10, false), matConduit));
    [-4.95, -4.62].forEach(cx => {
      const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.02, 8, 12, Math.PI), matBracket);
      clamp.position.set(cx, 2.12, -1.17); clamp.rotation.y = Math.PI / 2;
      u3d.grpStep6.add(clamp);
    });

    addInstallLabel(4, u3d.grpStep6, 'Ắc quy 12/24 V', [-5.7, 1.72, -0.45], PALETTE.powerRed, 1.24);
    addInstallLabel(4, u3d.grpStep6, 'Cầu chì & Công tắc', [-5.35, 2.86, -1.22], PALETTE.powerRed, 1.24);
    addInstallLabel(4, u3d.grpStep6, 'Dây nguồn đỏ (tách riêng)', [-4.45, 1.72, -0.6], PALETTE.powerRed, 1.24);

    // ---- STEP 7 GROUP: LIVE SIGNAL DOTS ALONG RS485 + 4G RING ----
    u3d.grpStep7 = new THREE.Group();
    vessel.add(u3d.grpStep7);

    for (let i = 0; i < 6; i++) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 12), new THREE.MeshBasicMaterial({ color: '#16a34a' }));
      dot.userData.t = i / 6;
      u3d.grpStep7.add(dot);
      u3d.signalDots.push(dot);
    }
    u3d.waveRing = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.34, 24),
      new THREE.MeshBasicMaterial({ color: '#1d4ed8', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    u3d.waveRing.rotation.x = Math.PI / 2;
    u3d.waveRing.position.set(cp.x + 0.48, cp.y + 1.8, cp.z);
    u3d.grpStep7.add(u3d.waveRing);

    addInstallLabel(5, u3d.grpStep7, 'Tín hiệu S1–S6 → RS485 → ESP32', [0.4, 2.85, -0.9], '#16a34a', 1.32);
    addInstallLabel(5, u3d.grpStep7, 'Màn hình, thẻ SD & 4G tại bến', [-4.15, 4.35, -0.8], '#1d4ed8', 1.32);

    // ---- POINTER RAYCASTING: CLICK SENSOR -> INSPECTOR; CLICK CABINET SCREEN -> 2D MODAL ----
    renderer.domElement.addEventListener('pointerdown', (e) => {
      u3d.pointerDown.set(e.clientX, e.clientY);
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - u3d.pointerDown.x, e.clientY - u3d.pointerDown.y) > 7) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      u3d.raycaster.setFromCamera(ndc, u3d.camera);

      // 1) Check cabinet screen first
      if (u3d.grpStep5.visible) {
        const scrHits = u3d.raycaster.intersectObject(u3d.lcdScreen, false);
        if (scrHits.length > 0) {
          drawCabinetScreenAndModal();
          const modal = document.getElementById('screenModal2D');
          if (modal) modal.classList.remove('hidden');
          return;
        }
      }

      // 2) Check sensors S1–S6 & G1 (MQ-137)
      const targets = Object.values(u3d.sensorMeshes).map(o => o.hitBox);
      const hits = u3d.raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const sid = hits[0].object.userData.sensorId;
        if (sid && typeof appState !== 'undefined') {
          appState.selectedSensorId = sid;
          if (typeof window.renderHoldLayoutTab === 'function') window.renderHoldLayoutTab();
          updateUnified3DSensors();
        }
      }
    });

    u3d.clock = new THREE.Clock();
    u3d.inited = true;

    applyUnifiedMode('monitor');
    updateUnified3DSensors();
    startUnifiedAnimLoop();
  }

  /* ==================== MODE & STEP CONTROLS ==================== */
  function flyTo(pos, target) {
    if (!u3d.camera || !u3d.controls) return;
    u3d.camLerp = {
      sPos: u3d.camera.position.clone(),
      ePos: new THREE.Vector3(...pos),
      sTgt: u3d.controls.target.clone(),
      eTgt: new THREE.Vector3(...target),
      t: 0
    };
  }

  function applyUnifiedMode(mode) {
    u3d.mode = mode === 'install' ? 'install' : 'monitor';

    // Toggle UI bars
    document.querySelectorAll('[data-v3d-mode]').forEach(btn => {
      const active = btn.dataset.v3dMode === u3d.mode;
      btn.className = active
        ? 'px-3 py-1.5 rounded-md text-xs font-bold bg-[#0d2b4e] text-white shadow-sm transition'
        : 'px-3 py-1.5 rounded-md text-xs font-semibold text-slate-700 hover:bg-slate-200/70 transition';
    });

    const monBar = document.getElementById('v3dMonitorBar');
    const insBar = document.getElementById('v3dInstallBar');
    if (monBar) monBar.classList.toggle('hidden', u3d.mode !== 'monitor');
    if (insBar) insBar.classList.toggle('hidden', u3d.mode !== 'install');

    if (!u3d.inited) return;

    if (u3d.mode === 'monitor') {
      // Monitor Mode: Show complete assembled system + live sensor readouts + live signal dots
      u3d.grpStep1.visible = false;
      u3d.grpStep2.visible = true;
      u3d.grpStep3.visible = false;
      u3d.grpStep4.visible = true;
      u3d.grpStep5.visible = true;
      u3d.grpStep6.visible = true;
      u3d.grpStep7.visible = true;
      u3d.lblPuWall.visible = u3d.showLabels;
      u3d.lblEngWall.visible = u3d.showLabels;
      u3d.stepLabels.forEach(arr => arr.forEach(sp => { sp.visible = false; }));
      u3d.doorOpen = false;
      syncDoorButtonLabel();
      setUnifiedCamera(u3d.activePreset || 'iso');
    } else {
      // Install 7-Step Mode
      selectInstallStep(u3d.installStep);
    }
    updateUnified3DSensors();
    setTimeout(resizeUnified3D, 30);
  }

  function selectInstallStep(idx) {
    u3d.installStep = Math.max(0, Math.min(5, idx));
    u3d.stepAnimT = 0;
    const st = INSTALL_STEPS[u3d.installStep];

    if (u3d.inited) {
      u3d.grpStep1.visible = u3d.installStep === 0;
      u3d.grpStep2.visible = u3d.installStep >= 1;
      u3d.grpStep3.visible = false;
      u3d.grpStep4.visible = u3d.installStep >= 2;
      u3d.grpStep5.visible = u3d.installStep >= 3;
      u3d.grpStep6.visible = u3d.installStep >= 4;
      u3d.grpStep7.visible = u3d.installStep >= 5;
      u3d.lblPuWall.visible = u3d.installStep <= 1;
      u3d.lblEngWall.visible = u3d.installStep <= 1;
      u3d.stepLabels.forEach((arr, i) => arr.forEach(sp => { sp.visible = (i === u3d.installStep); }));
      u3d.doorOpen = (u3d.installStep === 3);
      syncDoorButtonLabel();
      flyTo(st.cam.pos, st.cam.target);
    }

    // Update Install Bar UI
    const listEl = document.getElementById('v3dInstallStepBtns');
    if (listEl) {
      listEl.innerHTML = INSTALL_STEPS.map((item, i) => `
        <button type="button" data-v3d-step="${i}" class="px-2.5 py-1.5 rounded-md text-xs font-semibold border transition ${i === u3d.installStep ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}">
          ${item.num}. ${item.title}
        </button>
      `).join('');
      listEl.querySelectorAll('[data-v3d-step]').forEach(b => {
        b.addEventListener('click', () => selectInstallStep(Number(b.dataset.v3dStep)));
      });
    }
    const notesEl = document.getElementById('v3dInstallStepNotes');
    if (notesEl) {
      notesEl.innerHTML = `<strong class="text-slate-900">Bước ${st.num}/6 — ${st.title}:</strong> ` + st.notes.join(' ');
    }
    updateUnified3DSensors();
  }

  function syncDoorButtonLabel() {
    ['btn3dDoor', 'btn3dInstallDoor'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = u3d.doorOpen ? 'Đóng tủ IP65' : 'Mở tủ IP65';
    });
  }

  /* ==================== UPDATE SENSORS FROM SINGLE SOURCE OF TRUTH ==================== */
  function updateUnified3DSensors() {
    if (!u3d.inited) return;
    const data = readUnifiedTelemetry();
    const selId = (typeof appState !== 'undefined') ? appState.selectedSensorId : 'S3';

    ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].forEach(id => {
      const obj = u3d.sensorMeshes[id];
      const lbl = u3d.monitorLabels[id];
      if (!obj || !lbl) return;

      const isLost = !!data.lostMap[id];
      const isOver = !!data.overMap[id];
      const isSel = selId === id;

      let hex = '#16a34a';
      if (isLost) hex = '#d97706';
      else if (isOver) hex = '#dc2626';
      else if (u3d.mode === 'install' && u3d.installStep < 5) hex = PALETTE.probeBlue;

      obj.collar.material.color.set(isSel && u3d.mode === 'monitor' ? '#0284c7' : hex);
      if (obj.led) obj.led.material.color.set(hex);
      obj.probe.scale.setScalar(isSel && u3d.mode === 'monitor' ? 1.22 : 1.0);

      if (u3d.mode === 'monitor') {
        lbl.visible = u3d.showLabels;
        const txt = isLost ? `${id}: Mất kết nối` : `${id}: ${data.temps[id].toFixed(1)}°C`;
        const bg = isSel ? '#1d4ed8' : isOver ? '#fee2e2' : isLost ? '#fef3c7' : '#ffffff';
        const fg = isSel ? '#ffffff' : isOver ? '#991b1b' : isLost ? '#92400e' : '#0f172a';
        const bd = isOver ? '#dc2626' : isLost ? '#d97706' : '#1d4ed8';
        updateBillboardLabel(lbl, txt, bg, bd, fg);
      } else {
        lbl.visible = (u3d.installStep === 1);
        updateBillboardLabel(lbl, obj.baseName, '#ffffff', '#1d4ed8', '#0f172a');
      }
    });

    // Gas sensor G1 (MQ-137) — NO ppm!
    const gObj = u3d.sensorMeshes.G1;
    const gLbl = u3d.monitorLabels.G1;
    if (gObj && gLbl) {
      const isSel = selId === 'G1';
      if (u3d.mode === 'monitor') {
        gLbl.visible = u3d.showLabels;
        const txt = data.nh3Status === 'lost' ? 'NH₃: Mất kết nối' : (data.nh3Status === 'warn' ? 'NH₃: Đang tăng' : 'NH₃: Ổn định');
        const bg = isSel ? '#6d28d9' : data.nh3Status !== 'ok' ? '#fef3c7' : '#ffffff';
        const fg = isSel ? '#ffffff' : data.nh3Status !== 'ok' ? '#92400e' : '#0f172a';
        updateBillboardLabel(gLbl, txt, bg, PALETTE.gasPurple, fg);
      } else {
        gLbl.visible = (u3d.installStep === 2);
        updateBillboardLabel(gLbl, 'MQ-137 · Tấm chắn nước', '#ffffff', PALETTE.gasPurple, '#0f172a');
      }
    }

    drawCabinetScreenAndModal();
  }

  /* ==================== ANIMATION LOOP ==================== */
  function startUnifiedAnimLoop() {
    if (u3d.rafId) return;
    function tick() {
      u3d.rafId = requestAnimationFrame(tick);
      if (!u3d.inited) return;
      const panel = document.getElementById('vessel3dPanel');
      if (panel && panel.classList.contains('hidden')) return;

      const dt = u3d.clock.getDelta();
      const elapsed = u3d.clock.getElapsedTime();

      if (u3d.mode === 'install' && u3d.installPlaying && u3d.stepAnimT < 1) {
        u3d.stepAnimT = Math.min(1, u3d.stepAnimT + dt * 0.58);
      }
      const ease = 1 - Math.pow(1 - u3d.stepAnimT, 3);

      if (u3d.camLerp) {
        u3d.camLerp.t = Math.min(1, u3d.camLerp.t + dt * 1.6);
        const e = 1 - Math.pow(1 - u3d.camLerp.t, 3);
        u3d.camera.position.lerpVectors(u3d.camLerp.sPos, u3d.camLerp.ePos, e);
        u3d.controls.target.lerpVectors(u3d.camLerp.sTgt, u3d.camLerp.eTgt, e);
        if (u3d.camLerp.t >= 1) u3d.camLerp = null;
      }

      // Hatches smooth open/close
      const targetHatchRot = u3d.hatchesOpen ? -Math.PI * 0.55 : 0;
      if (u3d.hatch1Lid) u3d.hatch1Lid.rotation.x += (targetHatchRot - u3d.hatch1Lid.rotation.x) * 0.14;
      if (u3d.hatch2Lid) u3d.hatch2Lid.rotation.x += (targetHatchRot - u3d.hatch2Lid.rotation.x) * 0.14;

      // Hide cabin front glass when cabinet door is open
      if (u3d.cabFrontGlass) u3d.cabFrontGlass.visible = !u3d.doorOpen;

      // Cabinet door smooth slide-open to left
      const targetOpen = u3d.doorOpen ? (u3d.mode === 'install' && u3d.installStep === 3 ? ease : 1) : 0;
      const curX = u3d.cabDoor.position.x;
      const tgtX = u3d.cabPos.x - 1.66 * targetOpen;
      u3d.cabDoor.position.x += (tgtX - curX) * 0.18;
      u3d.cabDoor.position.z = u3d.cabPos.z + 0.22 + 0.08 * targetOpen;
      u3d.cabDoor.rotation.y = 0.16 * targetOpen;

      // Step-specific animations in Install Mode
      if (u3d.mode === 'install' && u3d.installStep === 1) {
        ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].forEach((id, i) => {
          const obj = u3d.sensorMeshes[id];
          const localT = Math.max(0, Math.min(1, (u3d.stepAnimT - i * 0.09) * 2.1));
          const e = 1 - Math.pow(1 - localT, 3);
          obj.probe.position.set(0, 0, 0);
          if (obj.mount === 'wallX-') obj.probe.position.x = -(1 - e) * 0.55;
          else if (obj.mount === 'wallX+') obj.probe.position.x = (1 - e) * 0.55;
          else if (obj.mount === 'wallZ+') obj.probe.position.z = (1 - e) * 0.55;
          else obj.probe.position.y = -(1 - e) * 0.45;
        });
      } else {
        ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].forEach(id => {
          if (u3d.sensorMeshes[id]) u3d.sensorMeshes[id].probe.position.set(0, 0, 0);
        });
      }

      if (u3d.mqUnit) {
        u3d.mqUnit.position.y = (u3d.mode === 'install' && u3d.installStep === 2) ? (1.76 - (1 - ease) * 0.65) : 1.76;
      }

      if (u3d.rs485Geo) {
        if (u3d.mode === 'install' && u3d.installStep === 2) {
          const tot = u3d.rs485Geo.index ? u3d.rs485Geo.index.count : u3d.rs485Geo.attributes.position.count;
          u3d.rs485Geo.setDrawRange(0, Math.floor(tot * ease));
        } else {
          u3d.rs485Geo.setDrawRange(0, Infinity);
        }
      }

      if (u3d.pwrGeo) {
        if (u3d.mode === 'install' && u3d.installStep === 4) {
          const tot = u3d.pwrGeo.index ? u3d.pwrGeo.index.count : u3d.pwrGeo.attributes.position.count;
          u3d.pwrGeo.setDrawRange(0, Math.floor(tot * ease));
        } else {
          u3d.pwrGeo.setDrawRange(0, Infinity);
        }
      }

      // Signal dots along RS485 in Monitor Mode OR Install Step 6
      const runDots = u3d.mode === 'monitor' || (u3d.mode === 'install' && u3d.installStep === 5 && u3d.installPlaying);
      if (runDots && u3d.rs485Curve) {
        u3d.signalDots.forEach(dot => {
          dot.userData.t = (dot.userData.t + dt * 0.25) % 1;
          dot.position.copy(u3d.rs485Curve.getPointAt(dot.userData.t));
        });
        const p = (elapsed * 0.75) % 1;
        const s = 0.8 + p * 2.4;
        u3d.waveRing.scale.set(s, s, 1);
        u3d.waveRing.material.opacity = Math.max(0, 0.8 * (1 - p));
      }

      u3d.controls.update();
      const panSl = document.getElementById('v3dPanSlider');
      if (panSl && document.activeElement !== panSl) {
        panSl.value = Math.max(-6, Math.min(5, u3d.controls.target.x)).toFixed(2);
      }
      u3d.renderer.render(u3d.scene, u3d.camera);
    }
    tick();
  }

  /* ==================== OVERRIDE LEGACY 3D APIs CLEANLY ==================== */
  function resizeUnified3D() {
    if (!u3d.inited || !u3d.renderer || !u3d.camera) return;
    const wrap = document.getElementById('vessel3dCanvasWrap');
    if (!wrap || !wrap.clientWidth || !wrap.clientHeight) return;
    u3d.camera.aspect = wrap.clientWidth / wrap.clientHeight;
    u3d.camera.updateProjectionMatrix();
    u3d.renderer.setSize(wrap.clientWidth, wrap.clientHeight);
  }

  function setUnifiedCutaway(on) {
    u3d.cutaway = !!on;
    if (typeof window.v3d !== 'undefined') window.v3d.cutaway = u3d.cutaway;
    if (typeof v3d !== 'undefined') v3d.cutaway = u3d.cutaway;
    if (u3d.frontBulwark) {
      u3d.frontBulwark.material.opacity = u3d.cutaway ? 0.0 : 0.96;
      u3d.frontBulwark.material.depthWrite = !u3d.cutaway;
    }
    if (u3d.holdFrontCutaway) {
      u3d.holdFrontCutaway.material.opacity = u3d.cutaway ? 0.0 : 0.88;
      u3d.holdFrontCutaway.material.depthWrite = !u3d.cutaway;
    }
    const btn = document.getElementById('btn3dCutaway');
    if (btn) {
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = u3d.cutaway ? 'Cắt vỏ xem hầm: BẬT' : 'Cắt vỏ xem hầm: TẮT';
    }
  }

  function setUnifiedHatchOpen(open) {
    u3d.hatchesOpen = !!open;
    if (typeof window.v3d !== 'undefined') window.v3d.hatchesOpen = u3d.hatchesOpen;
    if (typeof v3d !== 'undefined') v3d.hatchesOpen = u3d.hatchesOpen;
    const btn = document.getElementById('btn3dHatch');
    if (btn) {
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = u3d.hatchesOpen ? 'Đóng nắp hầm' : 'Mở nắp hầm';
    }
  }

  function toggleUnifiedLabels(forceState) {
    u3d.showLabels = typeof forceState === 'boolean' ? forceState : !u3d.showLabels;
    const btn = document.getElementById('btn3dToggleLabels');
    if (btn) {
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = u3d.showLabels ? 'Nhãn: BẬT' : 'Nhãn: ẨN';
    }
    if (u3d.lblPuWall) u3d.lblPuWall.visible = u3d.showLabels && u3d.mode === 'monitor';
    if (u3d.lblEngWall) u3d.lblEngWall.visible = u3d.showLabels && u3d.mode === 'monitor';
    updateUnified3DSensors();
  }

  function zoomUnified3D(factor) {
    if (!u3d.inited || !u3d.camera || !u3d.controls) return;
    u3d.camLerp = null;
    const off = u3d.camera.position.clone().sub(u3d.controls.target);
    const next = Math.max(u3d.controls.minDistance, Math.min(u3d.controls.maxDistance, off.length() * factor));
    off.setLength(next);
    u3d.camera.position.copy(u3d.controls.target).add(off);
    u3d.controls.update();
  }

  function setUnifiedCamera(preset) {
    u3d.activePreset = preset || 'iso';
    const presets = {
      iso:   { pos: [6.8, 3.65, 8.6],  target: [-0.25, 1.75, -0.35] },
      side:  { pos: [0.6, 1.9, 10.6],  target: [0.6, 1.5, -0.2] },
      top:   { pos: [0.5, 11.2, 1.8],  target: [0.5, 1.0, -0.2] },
      holds: { pos: [1.85, 2.85, 8.4], target: [1.7, 1.2, -0.15] }
    };
    const p = presets[u3d.activePreset] || presets.iso;
    flyTo(p.pos, p.target);
    document.querySelectorAll('.cam-preset-btn').forEach(b => {
      const active = b.dataset.camPreset === u3d.activePreset;
      b.className = active
        ? 'cam-preset-btn px-2.5 py-1.5 sm:py-1 rounded font-bold bg-sky-100 text-sky-800 border border-sky-200'
        : 'cam-preset-btn px-2.5 py-1.5 sm:py-1 rounded font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-100';
    });
  }

  /* ==================== WIRE UI & OVERRIDE GLOBAL FUNCTIONS ==================== */
  function installUnified3DHooks() {
    // Override legacy 3D globals in index.html
    window.ensureVessel3D = buildUnified3D;
    window.resizeVessel3D = resizeUnified3D;
    window.updateVessel3DSensors = updateUnified3DSensors;
    window.setVessel3DCutaway = setUnifiedCutaway;
    window.setVessel3DHatchOpen = setUnifiedHatchOpen;
    window.toggleVessel3DLabels = toggleUnifiedLabels;
    window.zoomVessel3D = zoomUnified3D;
    window.setVessel3DCamera = setUnifiedCamera;

    // Also patch triggerLiveOverheatIncident, triggerLiveAmmoniaIncident, resolveLiveIncident so "Báo động nhiệt" & "Hạ nhiệt" sync 3D + cabinet screen immediately!
    ['triggerLiveOverheatIncident', 'triggerLiveAmmoniaIncident', 'resolveLiveIncident'].forEach(fnName => {
      if (typeof window[fnName] === 'function' && !window[fnName]._u3dPatched) {
        const orig = window[fnName];
        window[fnName] = function () {
          const res = orig.apply(this, arguments);
          updateUnified3DSensors();
          return res;
        };
        window[fnName]._u3dPatched = true;
      }
    });

    // Wire Mode Switcher ("Giám sát" / "Lắp đặt 7 bước")
    document.querySelectorAll('[data-v3d-mode]').forEach(btn => {
      btn.addEventListener('click', () => applyUnifiedMode(btn.dataset.v3dMode));
    });

    // Wire Ice Toggle
    const btnIce = document.getElementById('btn3dIce');
    if (btnIce) {
      btnIce.addEventListener('click', () => {
        u3d.iceVisible = !u3d.iceVisible;
        if (u3d.iceGroup) u3d.iceGroup.visible = u3d.iceVisible;
        btnIce.textContent = u3d.iceVisible ? 'Ẩn đá xay' : 'Hiện đá xay';
      });
    }

    // Wire Cabinet Door Toggle (both Monitor & Install bars)
    ['btn3dDoor', 'btn3dInstallDoor'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.addEventListener('click', () => {
          u3d.doorOpen = !u3d.doorOpen;
          syncDoorButtonLabel();
          if (u3d.doorOpen) {
            flyTo([-4.95, 3.05, 3.85], [-4.95, 2.95, -1.05]);
          }
        });
      }
    });

    // Wire Install Play/Pause & Replay
    const btnPlay = document.getElementById('btn3dInstallPlayPause');
    if (btnPlay) {
      btnPlay.addEventListener('click', () => {
        u3d.installPlaying = !u3d.installPlaying;
        btnPlay.textContent = u3d.installPlaying ? 'Tạm dừng' : 'Tiếp tục';
      });
    }
    const btnRep = document.getElementById('btn3dInstallReplay');
    if (btnRep) {
      btnRep.addEventListener('click', () => {
        u3d.stepAnimT = 0;
        u3d.installPlaying = true;
        if (btnPlay) btnPlay.textContent = 'Tạm dừng';
      });
    }

    // Wire Horizontal Pan Slider (trượt trái/phải xem tàu)
    const panSlider = document.getElementById('v3dPanSlider');
    const panToX = (targetX) => {
      if (!u3d.inited || !u3d.camera || !u3d.controls) return;
      u3d.camLerp = null;
      const dx = targetX - u3d.controls.target.x;
      u3d.controls.target.x = targetX;
      u3d.camera.position.x += dx;
      u3d.controls.update();
    };
    if (panSlider) {
      panSlider.addEventListener('input', (e) => panToX(parseFloat(e.target.value)));
    }
    const btnPanCenter = document.getElementById('btn3dPanCenter');
    if (btnPanCenter) {
      btnPanCenter.addEventListener('click', () => {
        panToX(-0.25);
        if (panSlider) panSlider.value = '-0.25';
      });
    }

    // Wire 2D Screen Modal Close
    const btnClose2d = document.getElementById('btnCloseModal2D');
    if (btnClose2d) {
      btnClose2d.addEventListener('click', () => {
        const m = document.getElementById('screenModal2D');
        if (m) m.classList.add('hidden');
      });
    }

    // Auto-refresh cabinet screen every 3 seconds when 3D is open
    setInterval(() => {
      if (u3d.inited) drawCabinetScreenAndModal();
    }, 3000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(installUnified3DHooks, 80));
  } else {
    setTimeout(installUnified3DHooks, 80);
  }
})();
