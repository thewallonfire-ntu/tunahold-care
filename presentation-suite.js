/* ==========================================================================
   TUNAHOLD CARE — PRESENTATION & SIMULATION SUITE (OFFLINE-READY)
   Dùng cho thuyết trình trước doanh nghiệp (máy chiếu + điện thoại)
   Mọi số liệu hiển thị đều là DỮ LIỆU MÔ PHỎNG.
   ========================================================================== */
(function () {
  'use strict';

  /* ==================== 1. STATE ==================== */
  const presState = {
    activeView: 'monitor', // monitor | architecture | waterproof | install | limitations
    selectedArchNode: 'esp32',
    stepIndex: 0, // 0..7
    stepPlaying: false,
    stepTimer: null,

    scenario: 'normal', // normal | s4_hot | probe_fault | cable_break | power_loss | no_4g | 4g_restored
    viewPerspective: 'onboard', // onboard | shore (useful especially in no_4g)
    thresholdTemp: 2.0,
    thresholdMinutes: 15,
    exceedMinutes: 0,
    fastForwardRunning: false,
    fastForwardTimer: null,
    sdBufferedCount: 0,
    sdSyncedCount: 0,
    lastShoreSyncTime: null,
    redAlarmTriggered: false
  };

  /* ==================== 2. STATIC CONTENT DEFINITIONS ==================== */
  const ARCH_NODES = [
    {
      id: 'sensors',
      title: 'Cảm biến trong hầm',
      short: 'S1–S6 & MQ-137',
      zone: 'Trong hầm composite',
      desc: '6 đầu dò nhiệt độ S1–S6 (chống nước IP68, vỏ inox 316) và cảm biến khí MQ-137 theo dõi xu hướng mùi NH₃ trong hầm bảo quản.'
    },
    {
      id: 'rs485_cable',
      title: 'Cáp RS485 chịu nước biển',
      short: 'Truyền có dây',
      zone: 'Từ hầm → buồng lái',
      desc: 'Truyền tín hiệu có dây theo chuẩn RS485 chống nhiễu tốt trên tàu máy, đi qua ốc siết cáp và trám kín lõi PU. Không dùng Wi-Fi trong hầm.'
    },
    {
      id: 'rs485_conv',
      title: 'Mạch chuyển RS485',
      short: 'TTL ↔ RS485',
      zone: 'Trong tủ buồng lái',
      desc: 'Chuyển đổi tín hiệu vi sai RS485 từ đường dây hầm cá sang mức logic để vi điều khiển ESP32 đọc ổn định.'
    },
    {
      id: 'esp32',
      title: 'ESP32 ở buồng lái',
      short: 'Bộ xử lý trung tâm',
      zone: 'Tủ IP65 buồng lái',
      desc: 'Đọc dữ liệu S1–S6 & MQ-137, kiểm tra lỗi đứt dây/hỏng đầu dò, đối chiếu ngưỡng nhiệt + thời gian duy trì, điều khiển còi/đèn/màn hình và ghi thẻ SD.'
    },
    {
      id: 'local_io',
      title: 'Còi, Đèn, Màn hình & Thẻ SD',
      short: 'Cảnh báo & Lưu tại chỗ',
      zone: 'Tại buồng lái',
      desc: 'Hoạt động độc lập 100% không cần Internet: báo động ngay cho thuyền viên bằng còi/đèn/màn hình và lưu lịch sử vào thẻ nhớ SD.'
    },
    {
      id: 'sim4g',
      title: 'Module 4G (chỉ khi có sóng)',
      short: 'Đồng bộ khi gần bờ',
      zone: 'Tủ buồng lái',
      desc: 'Chỉ truyền dữ liệu khi tàu vào vùng có sóng di động 4G. Khi tàu ra khơi mất sóng, hệ thống trên tàu vẫn đo, cảnh báo và lưu thẻ SD bình thường.'
    },
    {
      id: 'server',
      title: 'Máy chủ & Web quản lý',
      short: 'Xem trên bờ khi có đồng bộ',
      zone: 'Trên bờ',
      desc: 'Nhận dữ liệu từ module 4G khi tàu có sóng, lưu lịch sử theo mốc thời gian và hiển thị lên giao diện web cho chủ tàu/doanh nghiệp.'
    }
  ];

  const PROCESS_STEPS = [
    {
      num: 1,
      title: 'Chuẩn bị',
      icon: 'clipboard-check',
      location: 'Tại bến trước chuyến biển',
      summary: 'Kiểm tra nguồn 12/24 V, thẻ SD, còi/đèn báo và đối chiếu tín hiệu các đầu dò S1–S6, MQ-137 trước khi tàu xuất bến.'
    },
    {
      num: 2,
      title: 'Đo',
      icon: 'thermometer',
      location: 'Trong hầm composite',
      summary: '6 đầu dò nhiệt độ S1–S6 đo nhiệt tại các vị trí trọng yếu và MQ-137 đọc xu hướng khí trong hầm theo chu kỳ.'
    },
    {
      num: 3,
      title: 'Truyền',
      icon: 'cable',
      location: 'Cáp RS485 → Mạch chuyển',
      summary: 'Dữ liệu truyền có dây qua cáp RS485 chịu nước biển lên mạch chuyển RS485 ở buồng lái (không dùng Wi-Fi).'
    },
    {
      num: 4,
      title: 'Xử lý',
      icon: 'cpu',
      location: 'ESP32 tại buồng lái',
      summary: 'ESP32 lọc nhiễu, kiểm tra lỗi đầu dò/đứt dây và so sánh nhiệt độ với ngưỡng cài đặt cùng thời gian duy trì (VD: > 2°C liên tục 15 phút).'
    },
    {
      num: 5,
      title: 'Cảnh báo',
      icon: 'siren',
      location: 'Còi, đèn & màn hình buồng lái',
      summary: 'Khi vượt ngưỡng đủ thời gian hoặc phát hiện sự cố cảm biến/đứt dây, bật còi, đèn và hiện cảnh báo tại chỗ cho thuyền viên.'
    },
    {
      num: 6,
      title: 'Lưu',
      icon: 'hard-drive',
      location: 'Thẻ nhớ SD trên tàu',
      summary: 'Mọi bản ghi nhiệt độ, xu hướng khí và sự kiện cảnh báo được ghi vào thẻ SD kèm mốc thời gian, không mất dữ liệu khi xa bờ.'
    },
    {
      num: 7,
      title: 'Gửi về bờ',
      icon: 'radio-tower',
      location: 'Module 4G → Máy chủ',
      summary: 'Khi tàu vào vùng phủ sóng 4G, module 4G gửi dữ liệu mới và đồng bộ các bản ghi đã lưu đệm từ thẻ SD lên máy chủ.'
    },
    {
      num: 8,
      title: 'Bảo trì',
      icon: 'wrench',
      location: 'Tại bến sau chuyến biển',
      summary: 'Rửa nước ngọt đầu dò/ốc siết cáp, kiểm tra gioăng tủ IP65, thay gói hút ẩm, kiểm tra dây dẫn và đối chiếu đầu dò cho chuyến sau.'
    }
  ];

  const SCENARIOS = {
    normal: {
      id: 'normal',
      label: 'Bình thường',
      shortBadge: 'Ổn định',
      btnClass: 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100',
      activeClass: 'bg-emerald-600 border-emerald-700 text-white shadow-md',
      alertTitle: 'Hệ thống hoạt động bình thường (Dữ liệu mô phỏng)',
      alertLevel: 'ok',
      alertText: 'Các đầu dò S1–S6 trong ngưỡng cho phép, đường truyền RS485 ổn định, nguồn 12/24 V bình thường, thẻ SD đang ghi dữ liệu.',
      actionText: 'Thuyền viên theo dõi định kỳ trên màn hình buồng lái, đảm bảo nắp hầm đóng kín sau mỗi lần nạp cá hoặc bổ sung đá.',
      backupText: 'Dữ liệu luôn được lưu song song trên thẻ SD cục bộ; có thể kiểm tra đối chứng nhiệt độ tâm cá bằng que đo cầm tay khi cần.'
    },
    s4_hot: {
      id: 's4_hot',
      label: 'S4 tăng nhiệt',
      shortBadge: 'Cảnh báo nhiệt',
      btnClass: 'bg-rose-50 border-rose-300 text-rose-900 hover:bg-rose-100',
      activeClass: 'bg-rose-600 border-rose-700 text-white shadow-md',
      alertTitle: 'Điểm S4 (vách giáp buồng máy) tăng vượt ngưỡng!',
      alertLevel: 'danger',
      alertText: 'Đầu dò S4 mô phỏng tăng lên 3.4°C (vượt ngưỡng ví dụ 2.0°C). Hệ thống bắt đầu đếm thời gian duy trì; nếu vượt liên tục đủ 15 phút sẽ kích hoạt BÁO ĐỘNG ĐỎ (còi + đèn).',
      actionText: 'Kiểm tra khu vực hầm 1 sát vách buồng máy, kiểm tra độ kín nắp hầm, bổ sung đá lạnh/đá sệt tại vùng tăng nhiệt và ghi nhận nhật ký.',
      backupText: 'Dùng que đo nhiệt độ cầm tay kiểm tra trực tiếp khối đá và tâm cá gần vách máy; nếu đá tan nhanh, ưu tiên chuyển cá sang ngăn lạnh ổn định hơn.'
    },
    probe_fault: {
      id: 'probe_fault',
      label: 'Hỏng đầu dò',
      shortBadge: 'Lỗi cảm biến S4',
      btnClass: 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100',
      activeClass: 'bg-amber-600 border-amber-700 text-white shadow-md',
      alertTitle: 'Phát hiện lỗi đầu dò S4 — Không hiển thị số cũ như số mới',
      alertLevel: 'warn',
      alertText: 'Đầu dò S4 trả về tín hiệu lỗi / ngoài dải đo. Giao diện hiển thị rõ "LỖI ĐẦU DÒ (--)" để tránh gây hiểu nhầm bằng số đo cũ. Các đầu dò S1–S3, S5–S6 vẫn hoạt động.',
      actionText: 'Kiểm tra đầu nối/cáp của S4 khi thuận tiện; theo dõi sát các đầu dò lân cận (S3, S5) để ước lượng tình trạng khu vực hầm 1.',
      backupText: 'Đo bổ sung bằng nhiệt kế cầm tay tại vùng vách máy; chuẩn bị đầu dò dự phòng để thay thế khi tàu cập bến.'
    },
    cable_break: {
      id: 'cable_break',
      label: 'Đứt dây',
      shortBadge: 'Mất RS485',
      btnClass: 'bg-orange-50 border-orange-300 text-orange-900 hover:bg-orange-100',
      activeClass: 'bg-orange-600 border-orange-700 text-white shadow-md',
      alertTitle: 'Mất tín hiệu tuyến cáp RS485 từ hầm lên buồng lái!',
      alertLevel: 'danger',
      alertText: 'ESP32 không nhận được gói tin từ toàn bộ đầu dò S1–S6 và MQ-137. Tất cả ô số liệu chuyển sang "MẤT TÍN HIỆU (--)", tuyệt đối không giữ số cũ như số mới.',
      actionText: 'Báo đèn/còi lỗi đường truyền tại buồng lái; kiểm tra giắc nối, ốc siết cáp và đoạn dây RS485 ngoài hầm xem có bị đứt, tuột hoặc ngấm nước không.',
      backupText: 'Chuyển ngay sang chế độ kiểm tra nhiệt độ hầm thủ công định kỳ bằng nhiệt kế cầm tay và ghi sổ tay chuyến biển cho đến khi khắc phục dây.'
    },
    power_loss: {
      id: 'power_loss',
      label: 'Mất điện',
      shortBadge: 'Mất nguồn 12/24V',
      btnClass: 'bg-slate-100 border-slate-300 text-slate-900 hover:bg-slate-200',
      activeClass: 'bg-slate-800 border-slate-900 text-white shadow-md',
      alertTitle: 'Mất nguồn cấp 12/24 V từ hệ thống điện tàu!',
      alertLevel: 'danger',
      alertText: 'Tủ điều khiển ESP32 ngừng cấp nguồn chính. Không có số liệu mới được cập nhật (hiển thị "MẤT NGUỒN (--)"). Dữ liệu trước thời điểm mất điện đã an toàn trên thẻ SD.',
      actionText: 'Kiểm tra cầu chì riêng của tủ IoT, công tắc nguồn và bình ắc quy 12/24 V trên tàu; đóng lại nguồn sau khi xác nhận an toàn điện.',
      backupText: 'Kiểm tra hầm thủ công bằng que đo cầm tay trong thời gian mất điện; khi có điện lại, ESP32 tự khởi động và tiếp tục ghi nối tiếp vào thẻ SD.'
    },
    no_4g: {
      id: 'no_4g',
      label: 'Mất sóng 4G',
      shortBadge: 'Xa bờ · Lưu SD',
      btnClass: 'bg-indigo-50 border-indigo-300 text-indigo-900 hover:bg-indigo-100',
      activeClass: 'bg-indigo-600 border-indigo-700 text-white shadow-md',
      alertTitle: 'Tàu ra vùng không có sóng 4G — Trên tàu vẫn hoạt động bình thường',
      alertLevel: 'info',
      alertText: 'Tại buồng lái: S1–S6, còi, đèn, màn hình và lưu thẻ SD hoạt động bình thường (không cần Internet). Tại máy chủ trên bờ: hiển thị rõ "Mất sóng 4G — Chưa có dữ liệu mới", không giả lập số liệu trực tiếp.',
      actionText: 'Thuyền viên tiếp tục theo dõi trực tiếp trên màn hình buồng lái như bình thường, không cần thao tác gì với module 4G.',
      backupText: 'Toàn bộ dữ liệu trong thời gian mất sóng được lưu đệm vào thẻ nhớ SD kèm mốc thời gian để tự động gửi bù khi tàu vào vùng có sóng.'
    },
    '4g_restored': {
      id: '4g_restored',
      label: 'Có sóng trở lại',
      shortBadge: 'Đang đồng bộ SD',
      btnClass: 'bg-sky-50 border-sky-300 text-sky-900 hover:bg-sky-100',
      activeClass: 'bg-sky-600 border-sky-700 text-white shadow-md',
      alertTitle: 'Module 4G kết nối lại — Đang đồng bộ dữ liệu đệm từ thẻ SD lên máy chủ',
      alertLevel: 'ok',
      alertText: 'Tàu đã vào vùng phủ sóng 4G. Hệ thống tự động gửi dữ liệu hiện tại và đẩy bù các bản ghi lưu trên thẻ SD theo đúng mốc thời gian đã đo.',
      actionText: 'Kiểm tra trạng thái đồng bộ hoàn tất trên màn hình buồng lái hoặc giao diện web trên bờ.',
      backupText: 'Dữ liệu gốc vẫn được giữ bản sao trên thẻ nhớ SD để trích xuất trực tiếp tại bến nếu đường truyền 4G chập chờn.'
    }
  };

  /* ==================== 3. HELPERS ==================== */
  function nowTimeLabel() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function isSensorAffected(sensorId) {
    const sc = presState.scenario;
    if (sc === 'power_loss') return { lost: true, code: 'MẤT NGUỒN', detail: 'Mất nguồn 12/24 V — Không có số đo mới' };
    if (sc === 'cable_break') return { lost: true, code: 'MẤT TÍN HIỆU', detail: 'Đứt dây RS485 — Không nhận được tín hiệu từ hầm' };
    if (sc === 'probe_fault' && sensorId === 'S4') return { lost: true, code: 'LỖI ĐẦU DÒ', detail: 'Hỏng đầu dò S4 — Không hiển thị số cũ như số mới' };
    if (sc === 'no_4g' && presState.viewPerspective === 'shore') {
      return { lost: true, code: 'CHƯA CÓ DỮ LIỆU MỚI', detail: `Mất sóng 4G trên bờ (đồng bộ cuối: ${presState.lastShoreSyncTime || 'trước khi ra khơi'})` };
    }
    return { lost: false, code: null, detail: null };
  }

  function getSimulatedSensorTemp(v, sensorId) {
    if (!v || !v.readings || !v.readings.length) return null;
    const latest = v.readings[v.readings.length - 1];
    if (presState.scenario === 's4_hot' && sensorId === 'S4') {
      return Math.max(3.4, Number((presState.thresholdTemp + 1.4).toFixed(1)));
    }
    return latest.temps[sensorId];
  }

  /* ==================== 4. NAVIGATION BETWEEN 5 PRESENTATION VIEWS ==================== */
  function switchPresView(viewName) {
    presState.activeView = viewName;
    const views = {
      viewList: document.getElementById('viewList'),
      viewDetail: document.getElementById('viewDetail'),
      viewArchitecture: document.getElementById('viewArchitecture'),
      viewWaterproof: document.getElementById('viewWaterproof'),
      viewInstall: document.getElementById('viewInstall'),
      viewLimitations: document.getElementById('viewLimitations')
    };

    // Hide all 4 presentation sections first
    ['viewArchitecture', 'viewWaterproof', 'viewInstall', 'viewLimitations'].forEach(id => {
      if (views[id]) views[id].classList.add('hidden');
    });

    if (viewName === 'monitor') {
      if (typeof appState !== 'undefined' && appState.selectedVoyageId) {
        if (views.viewList) views.viewList.classList.add('hidden');
        if (views.viewDetail) views.viewDetail.classList.remove('hidden');
      } else {
        if (views.viewDetail) views.viewDetail.classList.add('hidden');
        if (views.viewList) views.viewList.classList.remove('hidden');
      }
    } else {
      if (views.viewList) views.viewList.classList.add('hidden');
      if (views.viewDetail) views.viewDetail.classList.add('hidden');
      const mapId = {
        architecture: 'viewArchitecture',
        waterproof: 'viewWaterproof',
        install: 'viewInstall',
        limitations: 'viewLimitations'
      }[viewName];
      if (mapId && views[mapId]) {
        views[mapId].classList.remove('hidden');
      }
      if (viewName === 'architecture') renderArchitectureAndProcess();
      if (viewName === 'waterproof') renderWaterproofPage();
      if (viewName === 'install') renderInstallPage();
      if (viewName === 'limitations') renderLimitationsPage();
    }

    // Update nav buttons
    document.querySelectorAll('#presentationNavBar .pres-nav-btn').forEach(btn => {
      const active = btn.dataset.presView === viewName;
      btn.className = active
        ? 'pres-nav-btn active shrink-0 inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold bg-[#0d2b4e] text-white shadow-sm transition'
        : 'pres-nav-btn shrink-0 inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 transition';
    });

    const mNav = document.getElementById('mobileDetailBottomNav');
    if (mNav && viewName !== 'monitor') mNav.classList.add('hidden');
    if (viewName === 'monitor' && typeof syncMobileDetailBottomNav === 'function') {
      syncMobileDetailBottomNav();
    }

    if (window.lucide) lucide.createIcons();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ==================== 5. VIEW: SƠ ĐỒ HỆ THỐNG & QUY TRÌNH 8 BƯỚC ==================== */
  function renderArchitectureAndProcess() {
    const container = document.getElementById('viewArchitecture');
    if (!container) return;

    const selNode = ARCH_NODES.find(n => n.id === presState.selectedArchNode) || ARCH_NODES[3];
    const activeStep = PROCESS_STEPS[presState.stepIndex] || PROCESS_STEPS[0];

    container.innerHTML = `
      <!-- Header Banner -->
      <div class="rounded-2xl p-4 sm:p-6 bg-gradient-to-r from-[#0d2b4e] to-[#164173] text-white shadow-md">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-400 text-slate-950 mb-2">
              <i data-lucide="wifi-off" class="w-3.5 h-3.5"></i>
              <span>TRÊN TÀU KHÔNG DÙNG WI-FI · KHÔNG CẦN INTERNET</span>
            </div>
            <h1 class="text-lg sm:text-2xl font-extrabold leading-snug text-white" style="color:#ffffff;">Sơ đồ hệ thống TunaHold Care &amp; Quy trình hoạt động 8 bước</h1>
            <p class="text-xs sm:text-sm text-sky-100 mt-1" style="color:#e0f2fe;">Toàn bộ việc đo, truyền RS485, cảnh báo tại buồng lái và lưu thẻ SD hoạt động độc lập trên tàu. Module 4G chỉ gửi dữ liệu về bờ khi tàu có sóng.</p>
          </div>
          <button type="button" id="btnArchJumpTo2D" class="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-md transition">
            <i data-lucide="layout-template" class="w-4 h-4"></i>
            <span>Mở sơ đồ hầm 2D (S1–S6 &amp; MQ-137)</span>
          </button>
        </div>
      </div>

      <!-- PART 1: INTERACTIVE SYSTEM ARCHITECTURE DIAGRAM -->
      <div class="card-surface p-4 sm:p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-slate-900">1. Sơ đồ kiến trúc hệ thống (Bấm vào từng khối để xem vai trò)</h2>
            <p class="text-xs text-slate-500">Luồng tín hiệu có dây từ hầm bảo quản composite lên buồng lái và đồng bộ 4G khi có sóng</p>
          </div>
          <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">Mô hình đề xuất · ĐH Nha Trang</span>
        </div>

        <!-- Explicit No-WiFi / No-Internet Callout -->
        <div class="p-3 sm:p-3.5 rounded-xl bg-amber-50 border-2 border-amber-300 flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs sm:text-sm text-amber-950">
          <div class="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
            <i data-lucide="wifi-off" class="w-5 h-5"></i>
          </div>
          <div>
            <strong>Nguyên tắc thiết kế trên tàu cá:</strong> <u>Không dùng Wi-Fi</u> (tránh nhiễu, mất kết nối qua vách hầm ẩm) và <u>không cần Internet</u> để vận hành. Khi ra khơi xa bờ không có sóng 4G, ESP32 vẫn đo, báo còi/đèn và lưu thẻ SD bình thường.
          </div>
        </div>

        <!-- Interactive SVG Architecture Diagram -->
        <div class="w-full overflow-x-auto custom-scrollbar bg-slate-50 rounded-xl border border-slate-200 p-3">
          <svg viewBox="0 0 1120 310" class="w-full min-w-[760px] h-auto select-none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <marker id="archArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" fill="#0369a1" />
              </marker>
              <marker id="archArrowDash" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" fill="#7c3aed" />
              </marker>
            </defs>

            <!-- Zone Backgrounds -->
            <rect x="10" y="14" width="195" height="282" rx="12" fill="#e0f2fe" stroke="#7dd3fc" stroke-width="1.5" />
            <text x="107" y="36" text-anchor="middle" font-size="11.5" font-weight="800" fill="#0369a1">TRONG HẦM COMPOSITE</text>

            <rect x="220" y="14" width="540" height="282" rx="12" fill="#f0fdf4" stroke="#86efac" stroke-width="1.5" />
            <text x="490" y="36" text-anchor="middle" font-size="11.5" font-weight="800" fill="#15803d">TRÊN TÀU · BUỒNG LÁI (KHÔNG CẦN INTERNET · KHÔNG WI-FI)</text>

            <rect x="775" y="14" width="335" height="282" rx="12" fill="#f5f3ff" stroke="#c4b5fd" stroke-width="1.5" stroke-dasharray="6,4" />
            <text x="942" y="36" text-anchor="middle" font-size="11.5" font-weight="800" fill="#6d28d9">CHỈ KHI CÓ SÓNG 4G (GẦN BỜ)</text>

            <!-- Connectors -->
            <line x1="190" y1="150" x2="232" y2="150" stroke="#0369a1" stroke-width="3" marker-end="url(#archArrow)" />
            <line x1="364" y1="150" x2="394" y2="150" stroke="#0369a1" stroke-width="3" marker-end="url(#archArrow)" />
            <line x1="518" y1="150" x2="548" y2="150" stroke="#0369a1" stroke-width="3" marker-end="url(#archArrow)" />
            <!-- ESP32 to Local IO (down/right) -->
            <path d="M 622,196 L 622,226" stroke="#0369a1" stroke-width="3" marker-end="url(#archArrow)" />
            <!-- ESP32 to 4G (dashed) -->
            <line x1="696" y1="150" x2="792" y2="150" stroke="#7c3aed" stroke-width="3" stroke-dasharray="7,4" marker-end="url(#archArrowDash)" />
            <line x1="936" y1="150" x2="968" y2="150" stroke="#7c3aed" stroke-width="3" stroke-dasharray="7,4" marker-end="url(#archArrowDash)" />

            <!-- Node 1: Sensors -->
            <g class="arch-node cursor-pointer" data-arch-node="sensors">
              <rect x="24" y="96" width="164" height="108" rx="10" fill="${selNode.id === 'sensors' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'sensors' ? '#38bdf8' : '#0284c7'}" stroke-width="${selNode.id === 'sensors' ? 3 : 2}" />
              <text x="106" y="124" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'sensors' ? '#ffffff' : '#0f172a'}">Cảm biến hầm</text>
              <text x="106" y="145" text-anchor="middle" font-size="11" font-weight="700" fill="${selNode.id === 'sensors' ? '#7dd3fc' : '#0369a1'}">S1–S6 (Nhiệt IP68)</text>
              <text x="106" y="164" text-anchor="middle" font-size="11" font-weight="700" fill="${selNode.id === 'sensors' ? '#c4b5fd' : '#6d28d9'}">MQ-137 (Khí NH₃)</text>
              <text x="106" y="186" text-anchor="middle" font-size="9.5" fill="${selNode.id === 'sensors' ? '#cbd5e1' : '#64748b'}">Bấm xem chi tiết</text>
            </g>

            <!-- Node 2: RS485 Cable -->
            <g class="arch-node cursor-pointer" data-arch-node="rs485_cable">
              <rect x="236" y="106" width="126" height="88" rx="10" fill="${selNode.id === 'rs485_cable' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'rs485_cable' ? '#38bdf8' : '#16a34a'}" stroke-width="${selNode.id === 'rs485_cable' ? 3 : 2}" />
              <text x="299" y="136" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'rs485_cable' ? '#ffffff' : '#0f172a'}">Cáp RS485</text>
              <text x="299" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="${selNode.id === 'rs485_cable' ? '#86efac' : '#15803d'}">Chịu nước biển</text>
              <text x="299" y="174" text-anchor="middle" font-size="10" fill="${selNode.id === 'rs485_cable' ? '#cbd5e1' : '#64748b'}">Có dây · Chống nhiễu</text>
            </g>

            <!-- Node 3: RS485 Converter -->
            <g class="arch-node cursor-pointer" data-arch-node="rs485_conv">
              <rect x="398" y="106" width="118" height="88" rx="10" fill="${selNode.id === 'rs485_conv' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'rs485_conv' ? '#38bdf8' : '#16a34a'}" stroke-width="${selNode.id === 'rs485_conv' ? 3 : 2}" />
              <text x="457" y="136" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'rs485_conv' ? '#ffffff' : '#0f172a'}">Mạch chuyển</text>
              <text x="457" y="155" text-anchor="middle" font-size="11.5" font-weight="700" fill="${selNode.id === 'rs485_conv' ? '#86efac' : '#15803d'}">RS485</text>
              <text x="457" y="174" text-anchor="middle" font-size="10" fill="${selNode.id === 'rs485_conv' ? '#cbd5e1' : '#64748b'}">Đổi tín hiệu số</text>
            </g>

            <!-- Node 4: ESP32 -->
            <g class="arch-node cursor-pointer" data-arch-node="esp32">
              <rect x="552" y="96" width="142" height="98" rx="10" fill="${selNode.id === 'esp32' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'esp32' ? '#38bdf8' : '#0284c7'}" stroke-width="${selNode.id === 'esp32' ? 3 : 2.5}" />
              <text x="623" y="128" text-anchor="middle" font-size="13" font-weight="800" fill="${selNode.id === 'esp32' ? '#ffffff' : '#0f172a'}">ESP32</text>
              <text x="623" y="148" text-anchor="middle" font-size="11" font-weight="700" fill="${selNode.id === 'esp32' ? '#7dd3fc' : '#0369a1'}">Ở buồng lái (IP65)</text>
              <text x="623" y="168" text-anchor="middle" font-size="10" fill="${selNode.id === 'esp32' ? '#cbd5e1' : '#64748b'}">Nguồn 12/24 V</text>
            </g>

            <!-- Node 5: Local Outputs (Còi, đèn, màn hình, thẻ SD) -->
            <g class="arch-node cursor-pointer" data-arch-node="local_io">
              <rect x="470" y="230" width="276" height="54" rx="10" fill="${selNode.id === 'local_io' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'local_io' ? '#38bdf8' : '#f59e0b'}" stroke-width="${selNode.id === 'local_io' ? 3 : 2}" />
              <text x="608" y="253" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'local_io' ? '#ffffff' : '#0f172a'}">Còi · Đèn · Màn hình · Thẻ SD</text>
              <text x="608" y="272" text-anchor="middle" font-size="10.5" font-weight="600" fill="${selNode.id === 'local_io' ? '#fde68a' : '#b45309'}">Cảnh báo &amp; lưu trữ tại chỗ (luôn hoạt động)</text>
            </g>

            <!-- Node 6: Module 4G -->
            <g class="arch-node cursor-pointer" data-arch-node="sim4g">
              <rect x="796" y="102" width="138" height="96" rx="10" fill="${selNode.id === 'sim4g' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'sim4g' ? '#a78bfa' : '#7c3aed'}" stroke-width="${selNode.id === 'sim4g' ? 3 : 2}" />
              <text x="865" y="132" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'sim4g' ? '#ffffff' : '#0f172a'}">Module 4G</text>
              <text x="865" y="152" text-anchor="middle" font-size="10.5" font-weight="700" fill="${selNode.id === 'sim4g' ? '#ddd6fe' : '#6d28d9'}">Chỉ khi có sóng</text>
              <text x="865" y="172" text-anchor="middle" font-size="9.5" fill="${selNode.id === 'sim4g' ? '#cbd5e1' : '#64748b'}">Đồng bộ đệm từ SD</text>
            </g>

            <!-- Node 7: Server -->
            <g class="arch-node cursor-pointer" data-arch-node="server">
              <rect x="972" y="102" width="124" height="96" rx="10" fill="${selNode.id === 'server' ? '#0d2b4e' : '#ffffff'}" stroke="${selNode.id === 'server' ? '#a78bfa' : '#7c3aed'}" stroke-width="${selNode.id === 'server' ? 3 : 2}" />
              <text x="1034" y="136" text-anchor="middle" font-size="12" font-weight="800" fill="${selNode.id === 'server' ? '#ffffff' : '#0f172a'}">Máy chủ</text>
              <text x="1034" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="${selNode.id === 'server' ? '#ddd6fe' : '#6d28d9'}">Web trên bờ</text>
              <text x="1034" y="174" text-anchor="middle" font-size="9.5" fill="${selNode.id === 'server' ? '#cbd5e1' : '#64748b'}">Nhận khi có 4G</text>
            </g>
          </svg>
        </div>

        <!-- Selected Node Details Box -->
        <div class="p-4 rounded-xl bg-sky-50 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded-md text-[10.5px] font-extrabold bg-[#0d2b4e] text-white uppercase">${selNode.zone}</span>
              <h3 class="text-sm sm:text-base font-extrabold text-slate-900">${selNode.title} (${selNode.short})</h3>
            </div>
            <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">${selNode.desc}</p>
          </div>
          <div class="flex flex-wrap gap-1.5 shrink-0">
            ${ARCH_NODES.map(n => `
              <button type="button" data-arch-node="${n.id}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition ${n.id === selNode.id ? 'bg-[#0d2b4e] text-white border-[#0d2b4e]' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}">${n.short}</button>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- PART 2: 8-STEP ANIMATED WORKFLOW -->
      <div class="card-surface p-4 sm:p-6 space-y-4">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-slate-900">2. Quy trình hoạt động 8 bước (Có hiệu ứng chạy từng bước)</h2>
            <p class="text-xs text-slate-500">Bấm "Chạy từng bước" để trình diễn trực tiếp luồng vận hành khép kín từ lúc chuẩn bị đến khi bảo trì</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" id="btnStepPrev" class="px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300">← Bước trước</button>
            <button type="button" id="btnStepTogglePlay" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold ${presState.stepPlaying ? 'bg-amber-500 hover:bg-amber-600 text-slate-950' : 'bg-[#0d2b4e] hover:bg-[#173d61] text-white'} shadow-sm transition">
              <i data-lucide="${presState.stepPlaying ? 'pause' : 'play'}" class="w-3.5 h-3.5"></i>
              <span>${presState.stepPlaying ? 'Tạm dừng' : 'Chạy từng bước'}</span>
            </button>
            <button type="button" id="btnStepNext" class="px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300">Bước tiếp →</button>
            <button type="button" id="btnStepReset" class="px-3 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 text-slate-600 border border-slate-200">Đặt lại</button>
          </div>
        </div>

        <!-- Progress bar -->
        <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div class="h-full bg-gradient-to-r from-sky-500 to-emerald-500 rounded-full transition-all duration-500" style="width: ${((presState.stepIndex + 1) / 8) * 100}%"></div>
        </div>

        <!-- 8 Step Cards Grid -->
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
          ${PROCESS_STEPS.map((st, idx) => {
            const isCurrent = idx === presState.stepIndex;
            const isDone = idx < presState.stepIndex;
            return `
              <button type="button" data-step-idx="${idx}" class="text-left p-3 rounded-xl border-2 transition-all duration-300 ${isCurrent ? 'bg-[#0d2b4e] text-white border-sky-400 shadow-lg scale-[1.03]' : isDone ? 'bg-emerald-50 border-emerald-300 text-emerald-950' : 'bg-white border-slate-200 text-slate-700 hover:border-sky-300'}">
                <div class="flex items-center justify-between gap-1 mb-2">
                  <span class="w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center ${isCurrent ? 'bg-sky-400 text-slate-950' : isDone ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}">${st.num}</span>
                  <i data-lucide="${st.icon}" class="w-4 h-4 ${isCurrent ? 'text-sky-300' : isDone ? 'text-emerald-600' : 'text-slate-400'}"></i>
                </div>
                <div class="text-xs sm:text-sm font-extrabold leading-tight">${st.title}</div>
                <div class="text-[10px] mt-1 ${isCurrent ? 'text-sky-200' : 'text-slate-500'} line-clamp-2">${st.location}</div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Active Step Spotlight -->
        <div class="p-4 sm:p-5 rounded-xl bg-gradient-to-r from-sky-50 to-white border-2 border-sky-300 flex flex-col sm:flex-row sm:items-center gap-4">
          <div class="w-12 h-12 rounded-2xl bg-[#0d2b4e] text-sky-300 flex items-center justify-center shrink-0 shadow-md">
            <i data-lucide="${activeStep.icon}" class="w-6 h-6"></i>
          </div>
          <div class="space-y-1 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-sky-600 text-white">Bước ${activeStep.num} / 8</span>
              <span class="text-xs font-semibold text-slate-500">${activeStep.location}</span>
            </div>
            <h3 class="text-base sm:text-lg font-extrabold text-slate-900">${activeStep.title}</h3>
            <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">${activeStep.summary}</p>
          </div>
        </div>
      </div>
    `;

    // Wire events inside #viewArchitecture
    container.querySelectorAll('[data-arch-node]').forEach(el => {
      el.addEventListener('click', () => {
        presState.selectedArchNode = el.dataset.archNode;
        renderArchitectureAndProcess();
      });
    });

    const btn2d = document.getElementById('btnArchJumpTo2D');
    if (btn2d) {
      btn2d.addEventListener('click', () => {
        ensureDemoVoyageSelected();
        switchPresView('monitor');
        if (typeof switchTab === 'function') switchTab('layout');
      });
    }

    container.querySelectorAll('[data-step-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        stopStepPlayer();
        presState.stepIndex = Number(btn.dataset.stepIdx);
        renderArchitectureAndProcess();
      });
    });

    const btnPrev = document.getElementById('btnStepPrev');
    const btnNext = document.getElementById('btnStepNext');
    const btnPlay = document.getElementById('btnStepTogglePlay');
    const btnReset = document.getElementById('btnStepReset');

    if (btnPrev) btnPrev.addEventListener('click', () => {
      stopStepPlayer();
      presState.stepIndex = (presState.stepIndex + 7) % 8;
      renderArchitectureAndProcess();
    });
    if (btnNext) btnNext.addEventListener('click', () => {
      stopStepPlayer();
      presState.stepIndex = (presState.stepIndex + 1) % 8;
      renderArchitectureAndProcess();
    });
    if (btnReset) btnReset.addEventListener('click', () => {
      stopStepPlayer();
      presState.stepIndex = 0;
      renderArchitectureAndProcess();
    });
    if (btnPlay) btnPlay.addEventListener('click', () => {
      if (presState.stepPlaying) {
        stopStepPlayer();
        renderArchitectureAndProcess();
      } else {
        presState.stepPlaying = true;
        renderArchitectureAndProcess();
        presState.stepTimer = setInterval(() => {
          presState.stepIndex = (presState.stepIndex + 1) % 8;
          if (presState.activeView === 'architecture') {
            renderArchitectureAndProcess();
          } else {
            stopStepPlayer();
          }
        }, 2000);
      }
    });

    if (window.lucide) lucide.createIcons();
  }

  function stopStepPlayer() {
    presState.stepPlaying = false;
    if (presState.stepTimer) {
      clearInterval(presState.stepTimer);
      presState.stepTimer = null;
    }
  }

  /* ==================== 6. VIEW: CHỐNG NƯỚC BIỂN & BẢO TRÌ ==================== */
  function renderWaterproofPage() {
    const container = document.getElementById('viewWaterproof');
    if (!container) return;

    const layers = [
      {
        title: 'Vỏ đầu dò & phụ kiện Inox 316',
        tag: 'Chống ăn mòn muối biển',
        icon: 'shield',
        color: 'sky',
        desc: 'Sử dụng thép không gỉ Inox 316 cho vỏ đầu dò nhiệt và các chi tiết gá lắp trong hầm cá để hạn chế rỉ sét trong môi trường nước đá mặn và dịch cá.'
      },
      {
        title: 'Đầu dò chuẩn IP68',
        tag: 'Trong hầm bảo quản',
        icon: 'droplets',
        color: 'blue',
        desc: 'Đầu dò nhiệt S1–S6 thiết kế kín nước chuẩn IP68, chịu ẩm ướt liên tục và nước đá tan trong hầm composite.'
      },
      {
        title: 'Tủ điều khiển chuẩn IP65',
        tag: 'Tại buồng lái',
        icon: 'box',
        color: 'indigo',
        desc: 'Tủ chứa ESP32, mạch chuyển RS485, thẻ SD và module 4G dùng vỏ kín bụi và chống tia nước bắn chuẩn IP65, lắp đặt gọn trong buồng lái.'
      },
      {
        title: 'Cáp chịu nước biển',
        tag: 'Đường truyền RS485',
        icon: 'cable',
        color: 'cyan',
        desc: 'Tuyến dây RS485 từ hầm lên buồng lái dùng cáp bọc chống ẩm, bền hơi muối và dầu mỡ trên tàu cá, đi trong ống bảo vệ.'
      },
      {
        title: 'Ốc siết cáp (Cable Gland)',
        tag: 'Chống thấm điểm vào dây',
        icon: 'lock',
        color: 'emerald',
        desc: 'Tất cả lỗ đưa dây vào tủ điện IP65 và hộp nối đều lắp ốc siết cáp có gioăng cao su siết chặt, ngăn nước và hơi muối lọt vào bên trong.'
      },
      {
        title: 'Trám kín lõi PU xuyên vách',
        tag: 'Bảo vệ cách nhiệt hầm',
        icon: 'layers',
        color: 'amber',
        desc: 'Tại vị trí dây cảm biến xuyên qua vách hầm composite, bắt buộc trám kín lõi PU chống thấm để nước đá không ngấm vào lớp cách nhiệt.'
      },
      {
        title: 'Gói hút ẩm trong tủ',
        tag: 'Chống đọng sương',
        icon: 'wind',
        color: 'teal',
        desc: 'Đặt gói hút ẩm bên trong tủ điện buồng lái để giảm độ ẩm không khí kín, hạn chế ngưng tụ sương trên linh kiện khi thay đổi nhiệt độ ngày/đêm.'
      },
      {
        title: 'Lớp phủ bo mạch (Conformal Coating)',
        tag: 'Bảo vệ mạch điện tử',
        icon: 'cpu',
        color: 'violet',
        desc: 'Phủ lớp bảo vệ chuyên dụng lên bề mặt bo mạch điện tử giúp chống ẩm mốc và oxy hóa chân linh kiện do hơi muối biển.'
      }
    ];

    container.innerHTML = `
      <div class="rounded-2xl p-4 sm:p-6 bg-gradient-to-r from-[#0d2b4e] to-[#0f4c5c] text-white shadow-md">
        <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-400 text-slate-950 mb-2">
          <i data-lucide="shield-check" class="w-3.5 h-3.5"></i>
          <span>THIẾT KẾ CHỊU MÔI TRƯỜNG BIỂN</span>
        </div>
        <h1 class="text-lg sm:text-2xl font-extrabold text-white" style="color:#ffffff;">Giải pháp chống nước biển &amp; Bảo trì sau chuyến</h1>
        <p class="text-xs sm:text-sm text-sky-100 mt-1" style="color:#e0f2fe;">Thiết bị điện tử trên tàu cá chịu ẩm mặn, rung lắc và nước đá liên tục — hệ thống được bảo vệ nhiều lớp từ đầu dò đến tủ buồng lái.</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        ${layers.map(item => `
          <div class="card-surface p-4 space-y-2.5 hover:border-sky-300 transition">
            <div class="flex items-center justify-between gap-2">
              <div class="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-[#0d2b4e] flex items-center justify-center shrink-0">
                <i data-lucide="${item.icon}" class="w-5 h-5"></i>
              </div>
              <span class="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-slate-100 text-slate-700">${item.tag}</span>
            </div>
            <h3 class="text-sm sm:text-base font-extrabold text-slate-900">${item.title}</h3>
            <p class="text-xs sm:text-[13px] text-slate-600 leading-relaxed">${item.desc}</p>
          </div>
        `).join('')}
      </div>

      <!-- Post-voyage Maintenance Card -->
      <div class="card-surface p-4 sm:p-6 border-l-4 border-emerald-500 space-y-3">
        <div class="flex items-center gap-2.5">
          <div class="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
            <i data-lucide="clipboard-list" class="w-5 h-5"></i>
          </div>
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-slate-900">Bảo trì định kỳ sau mỗi chuyến biển</h2>
            <p class="text-xs text-slate-500">Thực hiện khi tàu cập bến, hầm đã dỡ cá và vệ sinh sạch sẽ</p>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs sm:text-sm">
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div class="font-extrabold text-slate-900 mb-1">1. Rửa nước ngọt</div>
            <p class="text-slate-600">Rửa sạch muối bám trên đầu dò inox 316, ống bảo vệ dây và các ốc siết cáp sau chuyến biển.</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div class="font-extrabold text-slate-900 mb-1">2. Kiểm tra kín nước</div>
            <p class="text-slate-600">Kiểm tra gioăng tủ IP65, độ chặt ốc siết cáp và lớp trám kín lõi PU tại điểm xuyên vách hầm.</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div class="font-extrabold text-slate-900 mb-1">3. Thay gói hút ẩm</div>
            <p class="text-slate-600">Thay gói hút ẩm mới trong tủ buồng lái và kiểm tra bề mặt bo mạch phủ chống ẩm.</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div class="font-extrabold text-slate-900 mb-1">4. Kiểm tra đầu dò &amp; thẻ SD</div>
            <p class="text-slate-600">Bật thử hệ thống, đối chiếu giá trị S1–S6, MQ-137, thử còi/đèn và sao lưu dữ liệu thẻ SD.</p>
          </div>
        </div>
      </div>
    `;
    if (window.lucide) lucide.createIcons();
  }

  /* ==================== 7. VIEW: LẮP ĐẶT 7 BƯỚC ==================== */
  function renderInstallPage() {
    const container = document.getElementById('viewInstall');
    if (!container) return;

    const steps = [
      {
        num: 1,
        title: 'Khảo sát tàu & hầm composite',
        icon: 'search',
        desc: 'Đo đạc thực tế vị trí hầm bảo quản, khoảng cách lên buồng lái, tuyến đi dây an toàn và xác định nguồn điện 12/24 V trên tàu.'
      },
      {
        num: 2,
        title: 'Lắp đầu dò nhiệt độ (S1–S6)',
        icon: 'thermometer',
        desc: 'Cố định 6 đầu dò IP68 vỏ inox 316 đúng vị trí thiết kế (ngăn mũi, đáy hầm, giữa khối đá cá, vách máy, hố thu nước, miệng nắp) tránh va đập khi xếp cá.'
      },
      {
        num: 3,
        title: 'Lắp cảm biến khí (MQ-137)',
        icon: 'wind',
        desc: 'Lắp cảm biến MQ-137 ở trần hầm gần miệng nắp — nơi khí NH₃ dễ tích tụ — có hộp/lưới che tránh nước đá bắn trực tiếp.'
      },
      {
        num: 4,
        title: 'Đi dây cáp RS485',
        icon: 'cable',
        desc: 'Kéo cáp chịu nước biển từ hầm lên buồng lái trong ống bảo vệ, siết chặt ốc siết cáp và trám kín lõi PU tại điểm xuyên vách hầm.'
      },
      {
        num: 5,
        title: 'Lắp tủ điều khiển buồng lái',
        icon: 'box',
        desc: 'Gắn tủ IP65 chứa mạch chuyển RS485, ESP32, thẻ SD, còi/đèn/màn hình và module 4G tại vị trí dễ quan sát trong buồng lái, đặt gói hút ẩm.'
      },
      {
        num: 6,
        title: 'Đấu nguồn 12/24 V',
        icon: 'zap',
        desc: 'Thợ điện đấu nguồn 12/24 V từ hệ thống điện tàu qua cầu chì bảo vệ và công tắc riêng, đảm bảo cách điện và an toàn chống chập.'
      },
      {
        num: 7,
        title: 'Chạy thử & bàn giao hướng dẫn',
        icon: 'check-circle-2',
        desc: 'Kiểm tra tín hiệu S1–S6 & MQ-137, thử kích hoạt còi/đèn, kiểm tra ghi thẻ SD, thử gửi dữ liệu 4G tại bến và hướng dẫn thuyền viên sử dụng.'
      }
    ];

    container.innerHTML = `
      <div class="rounded-2xl p-4 sm:p-6 bg-gradient-to-r from-[#0d2b4e] to-[#1e3a5f] text-white shadow-md">
        <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-400 text-slate-950 mb-2">
          <i data-lucide="hard-hat" class="w-3.5 h-3.5"></i>
          <span>QUY TRÌNH THI CÔNG AN TOÀN</span>
        </div>
        <h1 class="text-lg sm:text-2xl font-extrabold text-white" style="color:#ffffff;">Quy trình lắp đặt hệ thống trên tàu (7 bước)</h1>
        <p class="text-xs sm:text-sm text-sky-100 mt-1" style="color:#e0f2fe;">Trình tự lắp đặt dự kiến cho tàu cá ngừ đại dương có hầm bảo quản composite.</p>
      </div>

      <!-- Mandatory Safety Notice -->
      <div class="p-4 rounded-xl bg-amber-50 border-2 border-amber-400 flex flex-col sm:flex-row sm:items-center gap-3 text-amber-950">
        <div class="w-11 h-11 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
          <i data-lucide="alert-triangle" class="w-6 h-6"></i>
        </div>
        <div class="text-xs sm:text-sm leading-relaxed">
          <strong class="text-sm sm:text-base block">Điều kiện bắt buộc khi lắp đặt:</strong>
          Chỉ thực hiện lắp đặt <strong>khi tàu neo đậu an toàn tại bến</strong> (hầm khô ráo, không có cá/đá) và <strong>có thợ kỹ thuật / thợ điện chuyên môn thực hiện</strong> để đảm bảo kín nước vách PU–Composite và an toàn hệ thống điện 12/24 V trên tàu.
        </div>
      </div>

      <!-- 7 Steps Timeline Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        ${steps.map(st => `
          <div class="card-surface p-4 sm:p-5 flex gap-3.5 items-start ${st.num === 7 ? 'md:col-span-2 lg:col-span-3 border-emerald-300 bg-emerald-50/40' : ''}">
            <div class="w-11 h-11 rounded-2xl bg-[#0d2b4e] text-white font-extrabold text-base flex items-center justify-center shrink-0 shadow-sm">
              ${st.num}
            </div>
            <div class="space-y-1 flex-1">
              <div class="flex items-center gap-2">
                <i data-lucide="${st.icon}" class="w-4 h-4 text-sky-700 shrink-0"></i>
                <h3 class="text-sm sm:text-base font-extrabold text-slate-900">Bước ${st.num}: ${st.title}</h3>
              </div>
              <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${st.desc}</p>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    if (window.lucide) lucide.createIcons();
  }

  /* ==================== 8. VIEW: HẠN CHẾ HỆ THỐNG ==================== */
  function renderLimitationsPage() {
    const container = document.getElementById('viewLimitations');
    if (!container) return;

    container.innerHTML = `
      <div class="rounded-2xl p-4 sm:p-6 bg-gradient-to-r from-[#0d2b4e] to-[#3b1d36] text-white shadow-md">
        <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-400 text-slate-950 mb-2">
          <i data-lucide="info" class="w-3.5 h-3.5"></i>
          <span>MINH BẠCH KHOA HỌC &amp; PHẠM VI ĐỀ TÀI</span>
        </div>
        <h1 class="text-lg sm:text-2xl font-extrabold text-white" style="color:#ffffff;">Hạn chế của hệ thống &amp; Phạm vi ứng dụng</h1>
        <p class="text-xs sm:text-sm text-slate-200 mt-1" style="color:#e2e8f0;">Trình bày trung thực các giới hạn kỹ thuật để doanh nghiệp và thuyền viên sử dụng đúng vai trò hỗ trợ của hệ thống.</p>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        <!-- Limitation 1: MQ-137 -->
        <div class="card-surface p-5 border-t-4 border-amber-500 space-y-3">
          <div class="w-11 h-11 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center">
            <i data-lucide="wind" class="w-6 h-6"></i>
          </div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">1. Cảm biến khí MQ-137 chỉ tham khảo xu hướng</h2>
          <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
            Cảm biến bán dẫn <strong>MQ-137 dễ bị ảnh hưởng bởi nhiệt độ, độ ẩm cao và nhiều mùi/khí hỗn hợp</strong> bên trong hầm cá. Vì vậy, giá trị đọc được chỉ dùng để <strong>theo dõi xu hướng biến động bất thường</strong>, không đủ cơ sở để kết luận trực tiếp mức độ ôi hỏng của cá.
          </p>
          <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
            Hướng xử lý: Chỉ dùng MQ-137 như kênh phụ trợ nhắc thuyền viên kiểm tra thông gió và đối chứng bằng kiểm tra thực tế.
          </div>
        </div>

        <!-- Limitation 2: Offshore 4G -->
        <div class="card-surface p-5 border-t-4 border-indigo-500 space-y-3">
          <div class="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-800 flex items-center justify-center">
            <i data-lucide="wifi-off" class="w-6 h-6"></i>
          </div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">2. Trên bờ chưa xem trực tiếp khi tàu xa bờ</h2>
          <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
            Hệ thống sử dụng <strong>module 4G</strong> nên khi tàu đánh bắt xa bờ ngoài vùng phủ sóng di động, <strong>người trên bờ chưa thể xem số liệu trực tiếp theo thời gian thực</strong>.
          </p>
          <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 font-medium">
            Hướng xử lý: Tại buồng lái vẫn đo, cảnh báo còi/đèn và lưu đầy đủ vào thẻ SD. Khi tàu vào vùng có sóng 4G, hệ thống tự động đồng bộ dữ liệu lên máy chủ (không hiển thị số cũ như số mới).
          </div>
        </div>

        <!-- Limitation 3: Does not replace fish inspection -->
        <div class="card-surface p-5 border-t-4 border-rose-500 space-y-3">
          <div class="w-11 h-11 rounded-2xl bg-rose-100 text-rose-800 flex items-center justify-center">
            <i data-lucide="clipboard-x" class="w-6 h-6"></i>
          </div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">3. Không thay thế kiểm tra chất lượng cá</h2>
          <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
            TunaHold Care chỉ theo dõi <strong>điều kiện môi trường trong hầm bảo quản</strong> (nhiệt độ tại các điểm cố định và xu hướng khí). Hệ thống <strong>không thay thế quy trình kiểm tra chất lượng cá</strong> của thuyền viên và đơn vị thu mua.
          </p>
          <div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-medium">
            Hướng xử lý: Luôn kết hợp đánh giá cảm quan, đo nhiệt độ tâm cá bằng que đo cầm tay và kiểm nghiệm chất lượng (TVB-N, histamine, vi sinh) theo yêu cầu.
          </div>
        </div>
      </div>

      <!-- Scope & Honesty Note -->
      <div class="card-surface p-4 sm:p-5 bg-slate-50 border border-slate-300 flex flex-col sm:flex-row sm:items-center gap-3 text-xs sm:text-sm text-slate-700">
        <div class="w-10 h-10 rounded-xl bg-[#0d2b4e] text-amber-300 flex items-center justify-center shrink-0">
          <i data-lucide="flask-conical" class="w-5 h-5"></i>
        </div>
        <div>
          <strong class="text-slate-900">Lưu ý về bản trình diễn này:</strong> Đây là <strong>mô hình đề xuất của sinh viên dùng dữ liệu mô phỏng</strong> để minh họa nguyên lý hoạt động trước doanh nghiệp. Hệ thống <strong>chưa lắp đặt vận hành thực tế trên tàu cá ngừ</strong>; mọi số liệu hiển thị đều được gắn nhãn <em>"Dữ liệu mô phỏng"</em>.
        </div>
      </div>
    `;
    if (window.lucide) lucide.createIcons();
  }

  /* ==================== 9. 7-SCENARIO SIMULATOR & THRESHOLD FAST-FORWARD ==================== */
  function renderSimControlPanel() {
    const panel = document.getElementById('simControlPanel');
    if (!panel) return;

    const sc = SCENARIOS[presState.scenario] || SCENARIOS.normal;
    const v = typeof getSelectedVoyage === 'function' ? getSelectedVoyage() : null;
    const s4Temp = getSimulatedSensorTemp(v, 'S4');
    const s4Affected = isSensorAffected('S4');

    const isExceeding = !s4Affected.lost && s4Temp !== null && s4Temp > presState.thresholdTemp;
    const pct = presState.thresholdMinutes > 0
      ? Math.min(100, Math.round((presState.exceedMinutes / presState.thresholdMinutes) * 100))
      : 0;
    const isRedAlarm = isExceeding && presState.exceedMinutes >= presState.thresholdMinutes;

    const alertColors = {
      ok: 'bg-emerald-50 border-emerald-300 text-emerald-950',
      info: 'bg-indigo-50 border-indigo-300 text-indigo-950',
      warn: 'bg-amber-50 border-amber-300 text-amber-950',
      danger: 'bg-rose-50 border-rose-300 text-rose-950'
    }[sc.alertLevel] || 'bg-slate-50 border-slate-300 text-slate-900';

    panel.innerHTML = `
      <!-- Top Row: Title + Demo Badge + Quick 2D Jump -->
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pb-3 border-b border-sky-200">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded-md text-[10.5px] font-extrabold bg-amber-400 text-slate-950 uppercase">Dữ liệu mô phỏng</span>
            <span class="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-[#0d2b4e] text-white">Chế độ Demo thuyết trình</span>
          </div>
          <h2 class="text-sm sm:text-base font-extrabold text-slate-900 mt-1">Mô phỏng 7 tình huống thực tế &amp; Kiểm thử ngưỡng thời gian (${presState.thresholdTemp.toFixed(1)}°C / ${presState.thresholdMinutes} phút)</h2>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <button type="button" id="btnSimJump2D" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-sky-50 text-[#0d2b4e] border border-sky-300 shadow-sm transition">
            <i data-lucide="map-pin" class="w-3.5 h-3.5 text-sky-600"></i>
            <span>Xem trên sơ đồ hầm 2D</span>
          </button>
          <button type="button" id="btnSimJumpArch" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition">
            <i data-lucide="network" class="w-3.5 h-3.5 text-sky-600"></i>
            <span>Sơ đồ &amp; 8 bước</span>
          </button>
        </div>
      </div>

      <!-- 7 Scenario Buttons -->
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        ${Object.values(SCENARIOS).map(item => {
          const active = item.id === presState.scenario;
          return `
            <button type="button" data-sim-scenario="${item.id}" class="px-2.5 py-2.5 rounded-xl text-xs font-extrabold border-2 transition text-center leading-tight ${active ? item.activeClass : item.btnClass}">
              <div>${item.label}</div>
              <div class="text-[10px] font-semibold mt-0.5 ${active ? 'opacity-95' : 'opacity-75'}">${item.shortBadge}</div>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Special Dual-View Strip for 4G Loss / Restored -->
      ${(presState.scenario === 'no_4g' || presState.scenario === '4g_restored') ? `
        <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div class="space-y-0.5">
            <div class="font-extrabold text-indigo-950">
              ${presState.scenario === 'no_4g'
                ? `Trạng thái 4G: Mất sóng xa bờ · Đang lưu đệm trên thẻ SD (${presState.sdBufferedCount} bản ghi mô phỏng)`
                : `Trạng thái 4G: Đã có sóng trở lại · Đã đồng bộ ${presState.sdSyncedCount} bản ghi từ thẻ SD lên máy chủ lúc ${presState.lastShoreSyncTime || nowTimeLabel()}`}
            </div>
            <div class="text-indigo-800">Chuyển góc nhìn để so sánh màn hình tại buồng lái trên tàu và màn hình web trên bờ:</div>
          </div>
          <div class="inline-flex rounded-lg bg-white p-1 border border-indigo-200 shrink-0 self-start sm:self-center">
            <button type="button" data-sim-persp="onboard" class="px-3 py-1.5 rounded-md text-xs font-bold transition ${presState.viewPerspective === 'onboard' ? 'bg-[#0d2b4e] text-white' : 'text-slate-600 hover:bg-slate-100'}">Buồng lái trên tàu</button>
            <button type="button" data-sim-persp="shore" class="px-3 py-1.5 rounded-md text-xs font-bold transition ${presState.viewPerspective === 'shore' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}">Máy chủ trên bờ</button>
          </div>
        </div>
      ` : ''}

      <!-- Scenario 3-Column Guidance: Cảnh báo | Cách xử lý | Dự phòng -->
      <div class="rounded-xl border-2 p-3.5 sm:p-4 space-y-3 ${alertColors}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs sm:text-sm font-extrabold flex items-center gap-2">
            <i data-lucide="${sc.alertLevel === 'danger' ? 'siren' : sc.alertLevel === 'warn' ? 'alert-triangle' : sc.alertLevel === 'info' ? 'wifi-off' : 'check-circle-2'}" class="w-4 h-4 shrink-0"></i>
            <span>${sc.alertTitle}</span>
          </div>
          ${presState.scenario === 'probe_fault' || presState.scenario === 'cable_break' || presState.scenario === 'power_loss' || (presState.scenario === 'no_4g' && presState.viewPerspective === 'shore')
            ? `<span class="px-2 py-0.5 rounded-full text-[10.5px] font-extrabold bg-slate-900 text-amber-300">Không hiển thị số cũ như số mới</span>`
            : ''}
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs leading-relaxed">
          <div class="p-3 rounded-lg bg-white/85 border border-black/10">
            <div class="font-extrabold text-slate-900 uppercase text-[10.5px] mb-1">1. Cảnh báo hiển thị</div>
            <p class="text-slate-700">${sc.alertText}</p>
          </div>
          <div class="p-3 rounded-lg bg-white/85 border border-black/10">
            <div class="font-extrabold text-slate-900 uppercase text-[10.5px] mb-1">2. Cách xử lý</div>
            <p class="text-slate-700">${sc.actionText}</p>
          </div>
          <div class="p-3 rounded-lg bg-white/85 border border-black/10">
            <div class="font-extrabold text-slate-900 uppercase text-[10.5px] mb-1">3. Phương án dự phòng</div>
            <p class="text-slate-700">${sc.backupText}</p>
          </div>
        </div>
      </div>

      <!-- Threshold & Time Fast-Forward Demo Bar (Item 5) -->
      <div class="rounded-xl bg-white border border-slate-200 p-3.5 sm:p-4 space-y-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-3 text-xs">
            <span class="font-extrabold text-slate-900 inline-flex items-center gap-1.5">
              <i data-lucide="timer" class="w-4 h-4 text-sky-700"></i>
              <span>Ngưỡng ví dụ &amp; Tua nhanh demo:</span>
            </span>
            <label class="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <span>Trên</span>
              <input id="inputSimThreshTemp" type="number" step="0.5" min="-5" max="15" value="${presState.thresholdTemp}" class="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900 text-center" />
              <span>°C</span>
            </label>
            <label class="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <span>liên tục</span>
              <input id="inputSimThreshMin" type="number" step="1" min="1" max="120" value="${presState.thresholdMinutes}" class="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900 text-center" />
              <span>phút → Báo đỏ</span>
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" id="btnSimFwd5" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300">+5 phút</button>
            <button type="button" id="btnSimFwd15" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300">+15 phút</button>
            <button type="button" id="btnSimToggleFF" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-extrabold ${presState.fastForwardRunning ? 'bg-rose-600 text-white' : 'bg-[#0d2b4e] hover:bg-[#173d61] text-white'}">
              <i data-lucide="${presState.fastForwardRunning ? 'pause' : 'fast-forward'}" class="w-3.5 h-3.5"></i>
              <span>${presState.fastForwardRunning ? 'Dừng tua' : 'Tua nhanh thời gian'}</span>
            </button>
            <button type="button" id="btnSimResetTimer" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700">Đặt lại 0p</button>
          </div>
        </div>

        <!-- Sustained Duration Progress Bar -->
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span class="font-bold ${isRedAlarm ? 'text-rose-700' : isExceeding ? 'text-amber-700' : 'text-slate-600'}">
              ${s4Affected.lost
                ? `S4 đang ở trạng thái: ${s4Affected.code} (không tính thời gian vượt ngưỡng khi mất tín hiệu)`
                : isRedAlarm
                  ? `BÁO ĐỘNG ĐỎ: S4 = ${s4Temp.toFixed(1)}°C vượt > ${presState.thresholdTemp.toFixed(1)}°C liên tục ${presState.exceedMinutes}/${presState.thresholdMinutes} phút!`
                  : isExceeding
                    ? `Cảnh báo vàng (chưa báo đỏ): S4 = ${s4Temp.toFixed(1)}°C đang vượt > ${presState.thresholdTemp.toFixed(1)}°C được ${presState.exceedMinutes}/${presState.thresholdMinutes} phút`
                    : `Bình thường: S4 = ${s4Temp !== null ? s4Temp.toFixed(1) + '°C' : '--'} (dưới ngưỡng ${presState.thresholdTemp.toFixed(1)}°C) · Bộ đếm: 0/${presState.thresholdMinutes} phút`}
            </span>
            <span class="font-mono font-extrabold ${isRedAlarm ? 'text-rose-700' : isExceeding ? 'text-amber-700' : 'text-slate-500'}">${presState.exceedMinutes} / ${presState.thresholdMinutes} phút</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-300 ${isRedAlarm ? 'bg-rose-600' : isExceeding ? 'bg-amber-500' : 'bg-emerald-500'}" style="width: ${isExceeding ? pct : 0}%"></div>
          </div>
        </div>
      </div>
    `;

    // Wire Simulator Events
    panel.querySelectorAll('[data-sim-scenario]').forEach(btn => {
      btn.addEventListener('click', () => applyScenario(btn.dataset.simScenario));
    });
    panel.querySelectorAll('[data-sim-persp]').forEach(btn => {
      btn.addEventListener('click', () => {
        presState.viewPerspective = btn.dataset.simPersp;
        refreshAllSyncedViews();
      });
    });

    const inpT = document.getElementById('inputSimThreshTemp');
    const inpM = document.getElementById('inputSimThreshMin');
    if (inpT) inpT.addEventListener('change', () => {
      const val = parseFloat(inpT.value);
      if (!isNaN(val)) {
        presState.thresholdTemp = val;
        evaluateSustainedAlarm();
        refreshAllSyncedViews();
      }
    });
    if (inpM) inpM.addEventListener('change', () => {
      const val = parseInt(inpM.value, 10);
      if (!isNaN(val) && val >= 1) {
        presState.thresholdMinutes = val;
        evaluateSustainedAlarm();
        refreshAllSyncedViews();
      }
    });

    const btn5 = document.getElementById('btnSimFwd5');
    const btn15 = document.getElementById('btnSimFwd15');
    const btnFF = document.getElementById('btnSimToggleFF');
    const btnResetT = document.getElementById('btnSimResetTimer');

    if (btn5) btn5.addEventListener('click', () => advanceDemoMinutes(5));
    if (btn15) btn15.addEventListener('click', () => advanceDemoMinutes(15));
    if (btnFF) btnFF.addEventListener('click', toggleFastForward);
    if (btnResetT) btnResetT.addEventListener('click', () => {
      stopFastForward();
      presState.exceedMinutes = 0;
      presState.redAlarmTriggered = false;
      dismissPresentationRedBanner();
      refreshAllSyncedViews();
    });

    const btnJump2D = document.getElementById('btnSimJump2D');
    if (btnJump2D) btnJump2D.addEventListener('click', () => {
      if (typeof switchTab === 'function') switchTab('layout');
      if (typeof switchLayoutViewMode === 'function') switchLayoutViewMode('2d');
      const holdSvg = document.getElementById('holdLayoutSvg');
      if (holdSvg) holdSvg.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    const btnJumpArch = document.getElementById('btnSimJumpArch');
    if (btnJumpArch) btnJumpArch.addEventListener('click', () => switchPresView('architecture'));

    if (window.lucide) lucide.createIcons();
  }

  function applyScenario(scenarioId) {
    stopFastForward();
    presState.scenario = scenarioId;
    presState.exceedMinutes = 0;
    presState.redAlarmTriggered = false;

    if (scenarioId === 'no_4g') {
      presState.sdBufferedCount = Math.max(12, presState.sdBufferedCount + 6);
      presState.lastShoreSyncTime = presState.lastShoreSyncTime || nowTimeLabel();
    } else if (scenarioId === '4g_restored') {
      presState.sdSyncedCount = Math.max(12, presState.sdBufferedCount || 18);
      presState.sdBufferedCount = 0;
      presState.lastShoreSyncTime = nowTimeLabel();
      presState.viewPerspective = 'onboard';
    } else {
      presState.viewPerspective = 'onboard';
    }

    if (scenarioId === 's4_hot') {
      if (typeof appState !== 'undefined') appState.selectedSensorId = 'S4';
      presState.exceedMinutes = 3; // Start at 3 min so presenter can show yellow -> fast-forward to 15 min red
    } else if (scenarioId === 'probe_fault') {
      if (typeof appState !== 'undefined') appState.selectedSensorId = 'S4';
    }

    dismissPresentationRedBanner();
    evaluateSustainedAlarm();
    refreshAllSyncedViews();

    if (typeof showToast === 'function') {
      const sc = SCENARIOS[scenarioId];
      showToast(`Mô phỏng: ${sc ? sc.label : scenarioId} (Dữ liệu mô phỏng)`, sc && sc.alertLevel === 'danger' ? 'error' : 'info');
    }
  }

  function advanceDemoMinutes(mins) {
    if (presState.scenario !== 's4_hot') {
      presState.scenario = 's4_hot';
      if (typeof appState !== 'undefined') appState.selectedSensorId = 'S4';
      if (typeof showToast === 'function') {
        showToast('Đã tự động bật kịch bản "S4 tăng nhiệt" để minh họa tua nhanh thời gian vượt ngưỡng.', 'info');
      }
    }
    presState.exceedMinutes = Math.min(presState.thresholdMinutes + 15, presState.exceedMinutes + mins);
    evaluateSustainedAlarm();
    refreshAllSyncedViews();
  }

  function toggleFastForward() {
    if (presState.fastForwardRunning) {
      stopFastForward();
      renderSimControlPanel();
      return;
    }
    if (presState.scenario !== 's4_hot') {
      presState.scenario = 's4_hot';
      if (typeof appState !== 'undefined') appState.selectedSensorId = 'S4';
    }
    presState.fastForwardRunning = true;
    renderSimControlPanel();
    presState.fastForwardTimer = setInterval(() => {
      presState.exceedMinutes += 1;
      evaluateSustainedAlarm();
      refreshAllSyncedViews();
      if (presState.exceedMinutes >= presState.thresholdMinutes) {
        stopFastForward();
        renderSimControlPanel();
      }
    }, 350);
  }

  function stopFastForward() {
    presState.fastForwardRunning = false;
    if (presState.fastForwardTimer) {
      clearInterval(presState.fastForwardTimer);
      presState.fastForwardTimer = null;
    }
  }

  function evaluateSustainedAlarm() {
    const v = typeof getSelectedVoyage === 'function' ? getSelectedVoyage() : null;
    const s4Temp = getSimulatedSensorTemp(v, 'S4');
    const s4Affected = isSensorAffected('S4');
    const isRed = !s4Affected.lost && s4Temp !== null && s4Temp > presState.thresholdTemp && presState.exceedMinutes >= presState.thresholdMinutes;

    const banner = document.getElementById('emergencyAlarmBanner');
    const overlay = document.getElementById('emergencyRedOverlay');
    const textEl = document.getElementById('alarmBannerText');
    const timerEl = document.getElementById('alarmBannerTimer');

    if (isRed) {
      presState.redAlarmTriggered = true;
      if (banner) banner.classList.remove('hidden');
      if (overlay) overlay.classList.remove('hidden');
      if (textEl) {
        textEl.textContent = `[Dữ liệu mô phỏng] BÁO ĐỘNG ĐỎ: S4 (vách buồng máy) = ${s4Temp.toFixed(1)}°C vượt ngưỡng > ${presState.thresholdTemp.toFixed(1)}°C liên tục ${presState.exceedMinutes} phút!`;
      }
      if (timerEl) {
        timerEl.textContent = `${String(presState.exceedMinutes).padStart(2, '0')}:00`;
      }
    } else if (presState.redAlarmTriggered) {
      presState.redAlarmTriggered = false;
      dismissPresentationRedBanner();
    }
  }

  function dismissPresentationRedBanner() {
    const banner = document.getElementById('emergencyAlarmBanner');
    const overlay = document.getElementById('emergencyRedOverlay');
    if (typeof liveAlarmState === 'undefined' || !liveAlarmState.active) {
      if (banner) banner.classList.add('hidden');
      if (overlay) overlay.classList.add('hidden');
    }
  }

  /* ==================== 10. SYNC SIMULATOR STATE INTO EXISTING TABS (NO STALE NUMBERS!) ==================== */
  function syncOverviewWithSimulator() {
    const grid = document.getElementById('overviewSensorGrid');
    const v = typeof getSelectedVoyage === 'function' ? getSelectedVoyage() : null;
    if (!grid || !v || typeof SENSORS === 'undefined') return;

    const latest = v.readings[v.readings.length - 1];
    if (!latest) return;

    // Also sync the top KPI summary strip so signal-loss NEVER displays stale numbers!
    const kpiRow = document.getElementById('overviewKpiRow');
    if (kpiRow) {
      const validTemps = SENSORS.filter(s => !isSensorAffected(s.id).lost).map(s => getSimulatedSensorTemp(v, s.id));
      const gasAffKpi = isSensorAffected('G1');
      const activeSensorsCount = validTemps.length + (gasAffKpi.lost ? 0 : 1);
      const allLost = activeSensorsCount === 0;
      const scObj = SCENARIOS[presState.scenario] || SCENARIOS.normal;

      if (allLost || presState.scenario === 'probe_fault' || presState.scenario === 's4_hot') {
        const avgStr = validTemps.length ? (validTemps.reduce((a, b) => a + b, 0) / validTemps.length).toFixed(1) + ' °C' : '-- °C';
        const maxStr = validTemps.length ? Math.max(...validTemps).toFixed(1) + ' °C' : '-- °C';
        const nh3Raw = typeof getReadingNh3 === 'function' ? getReadingNh3(latest) : 8.5;
        const nh3Str = gasAffKpi.lost ? 'Mất kết nối' : (nh3Raw >= 25 || presState.scenario === 's4_hot' ? 'Đang tăng (thử nghiệm)' : 'Ổn định (thử nghiệm)');
        kpiRow.innerHTML = `
          <div class="card-surface kpi-card p-4 ${allLost ? 'border-rose-300 bg-rose-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Nhiệt TB hầm</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-900">Mô phỏng</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${allLost ? 'text-rose-700 font-mono' : 'text-slate-900'} mt-2.5 leading-none">${avgStr}</div>
            <p class="text-[11px] ${allLost ? 'text-rose-700 font-bold' : 'text-slate-500'} mt-2">${allLost ? scObj.shortBadge + ' · Không hiện số cũ' : 'Tính trên các đầu dò còn tín hiệu'}</p>
          </div>
          <div class="card-surface kpi-card p-4 ${presState.scenario === 's4_hot' ? 'border-rose-400 bg-rose-50/60' : allLost ? 'border-rose-300 bg-rose-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Điểm nóng nhất</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-900">Mô phỏng</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${allLost || presState.scenario === 's4_hot' ? 'text-rose-700' : 'text-slate-900'} mt-2.5 leading-none">${maxStr}</div>
            <p class="text-[11px] text-slate-500 mt-2">${allLost ? 'Mất tín hiệu' : presState.scenario === 's4_hot' ? 'S4 vượt ngưỡng ' + presState.thresholdTemp.toFixed(1) + '°C' : 'Theo dõi đa điểm S1–S6'}</p>
          </div>
          <div class="card-surface kpi-card p-4 ${validTemps.length < 6 ? 'border-amber-300 bg-amber-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Cảm biến hoạt động</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${validTemps.length < 6 ? 'text-rose-700' : 'text-emerald-700'} mt-2.5 leading-none">${validTemps.length} / 6</div>
            <p class="text-[11px] text-slate-500 mt-2">${validTemps.length === 0 ? 'Toàn bộ mất kết nối' : validTemps.length < 6 ? 'S4 đang báo lỗi đầu dò' : '6 đầu dò PT100 ổn định'}</p>
          </div>
          <div class="card-surface kpi-card p-4 col-span-2 md:col-span-1">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Kịch bản đang chạy</span>
            </div>
            <div class="text-base sm:text-lg font-extrabold text-[#0d2b4e] mt-2.5 leading-snug">${scObj.label}</div>
            <p class="text-[11px] text-slate-500 mt-1.5">${scObj.shortBadge}</p>
          </div>
        `;
      }
    }

    const tempCards = SENSORS.map(s => {
      const aff = isSensorAffected(s.id);
      if (aff.lost) {
        return `
          <button type="button" data-inspect-sensor="${s.id}" class="text-left p-3 sm:p-3.5 rounded-xl border-2 border-dashed border-rose-300 bg-rose-50/70 hover:border-rose-400 transition">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-[11px] sm:text-xs font-bold text-slate-900 truncate">${s.id} · ${s.short}</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-extrabold bg-rose-600 text-white shrink-0">${aff.code}</span>
            </div>
            <div class="text-xl sm:text-2xl font-extrabold text-rose-700 mt-1.5 font-mono leading-tight">-- °C</div>
            <div class="text-[10px] sm:text-[11px] text-rose-800 truncate mt-1">Không hiển thị số cũ</div>
          </button>
        `;
      }
      const val = getSimulatedSensorTemp(v, s.id);
      const isOverDemo = val > presState.thresholdTemp;
      const c = isOverDemo
        ? { hex: presState.exceedMinutes >= presState.thresholdMinutes ? '#dc2626' : '#d97706' }
        : (typeof classifyTemp === 'function' ? classifyTemp(val, v.minTemp, v.maxTemp) : { hex: '#10b981' });
      return `
        <button type="button" data-inspect-sensor="${s.id}" class="text-left p-3 sm:p-3.5 rounded-xl border ${isOverDemo ? 'border-rose-400 bg-rose-50/60' : 'border-slate-200 hover:border-sky-400 hover:bg-sky-50/40'} transition">
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-[11px] sm:text-xs font-bold text-slate-800 truncate">${s.id} · ${s.short}</span>
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${c.hex}"></span>
          </div>
          <div class="text-xl sm:text-2xl font-extrabold ${isOverDemo ? 'text-rose-700' : 'text-slate-900'} mt-1.5 metric-num leading-tight">${val.toFixed(1)}<span class="text-xs font-bold ml-0.5">°C</span></div>
          <div class="text-[10px] sm:text-[11px] text-slate-500 truncate mt-1">${s.type} · Mô phỏng</div>
        </button>
      `;
    }).join('');

    const gasAff = isSensorAffected('G1');
    const nh3Val = typeof getReadingNh3 === 'function' ? getReadingNh3(latest) : (latest.nh3Ppm || 8.5);
    const nh3TrendText = (nh3Val >= 25 || presState.scenario === 's4_hot') ? 'Đang tăng (thử nghiệm)' : 'Ổn định (thử nghiệm)';
    const gasCard = gasAff.lost
      ? `
        <button type="button" data-inspect-sensor="G1" class="text-left p-3 sm:p-3.5 rounded-xl border-2 border-dashed border-rose-300 bg-rose-50/70 transition col-span-2 md:col-span-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-slate-900">${GAS_SENSOR.name}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-600 text-white">${gasAff.code}</span>
            </div>
            <div class="text-lg font-extrabold text-rose-700">Mất kết nối</div>
          </div>
          <div class="text-[11px] text-rose-800 mt-1">${gasAff.detail}</div>
        </button>
      `
      : `
        <button type="button" data-inspect-sensor="G1" class="text-left p-3 sm:p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:border-sky-400 transition col-span-2 md:col-span-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-violet-500 shrink-0"></span>
              <span class="text-xs font-bold text-slate-900">${GAS_SENSOR.name}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">Chỉ tham khảo xu hướng · Mô phỏng</span>
            </div>
            <div class="text-base sm:text-lg font-extrabold text-slate-900 leading-none">NH₃: ${nh3TrendText}</div>
          </div>
          <div class="text-[11px] text-slate-500 mt-1">MQ-137 dễ ảnh hưởng bởi nhiệt độ, độ ẩm trong hầm · Không thay thế kiểm tra chất lượng cá.</div>
        </button>
      `;

    grid.innerHTML = tempCards;
  }

  function syncHold2DWithSimulator() {
    const pinLayer = document.getElementById('svgSensorPins');
    const v = typeof getSelectedVoyage === 'function' ? getSelectedVoyage() : null;
    if (!pinLayer || !v || typeof SENSORS === 'undefined') return;
    const latest = v.readings[v.readings.length - 1];
    if (!latest) return;

    // Also sync the top KPI summary strip so signal-loss NEVER displays stale numbers!
    const kpiRow = document.getElementById('overviewKpiRow');
    if (kpiRow) {
      const validTemps = SENSORS.filter(s => !isSensorAffected(s.id).lost).map(s => getSimulatedSensorTemp(v, s.id));
      const gasAffKpi = isSensorAffected('G1');
      const activeSensorsCount = validTemps.length + (gasAffKpi.lost ? 0 : 1);
      const allLost = activeSensorsCount === 0;
      const scObj = SCENARIOS[presState.scenario] || SCENARIOS.normal;

      if (allLost || presState.scenario === 'probe_fault' || presState.scenario === 's4_hot') {
        const avgStr = validTemps.length ? (validTemps.reduce((a, b) => a + b, 0) / validTemps.length).toFixed(1) + ' °C' : '-- °C';
        const maxStr = validTemps.length ? Math.max(...validTemps).toFixed(1) + ' °C' : '-- °C';
        const nh3Raw = typeof getReadingNh3 === 'function' ? getReadingNh3(latest) : 8.5;
        const nh3Str = gasAffKpi.lost ? 'Mất kết nối' : (nh3Raw >= 25 || presState.scenario === 's4_hot' ? 'Đang tăng (thử nghiệm)' : 'Ổn định (thử nghiệm)');
        kpiRow.innerHTML = `
          <div class="card-surface kpi-card p-4 ${allLost ? 'border-rose-300 bg-rose-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Nhiệt TB hầm</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-900">Mô phỏng</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${allLost ? 'text-rose-700 font-mono' : 'text-slate-900'} mt-2.5 leading-none">${avgStr}</div>
            <p class="text-[11px] ${allLost ? 'text-rose-700 font-bold' : 'text-slate-500'} mt-2">${allLost ? scObj.shortBadge + ' · Không hiện số cũ' : 'Tính trên các đầu dò còn tín hiệu'}</p>
          </div>
          <div class="card-surface kpi-card p-4 ${presState.scenario === 's4_hot' ? 'border-rose-400 bg-rose-50/60' : allLost ? 'border-rose-300 bg-rose-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Điểm nóng nhất</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-900">Mô phỏng</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${allLost || presState.scenario === 's4_hot' ? 'text-rose-700' : 'text-slate-900'} mt-2.5 leading-none">${maxStr}</div>
            <p class="text-[11px] text-slate-500 mt-2">${allLost ? 'Mất tín hiệu' : presState.scenario === 's4_hot' ? 'S4 vượt ngưỡng ' + presState.thresholdTemp.toFixed(1) + '°C' : 'Theo dõi đa điểm S1–S6'}</p>
          </div>
          <div class="card-surface kpi-card p-4 ${validTemps.length < 6 ? 'border-amber-300 bg-amber-50/50' : ''}">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Cảm biến hoạt động</span>
            </div>
            <div class="text-2xl sm:text-[26px] font-extrabold ${validTemps.length < 6 ? 'text-rose-700' : 'text-emerald-700'} mt-2.5 leading-none">${validTemps.length} / 6</div>
            <p class="text-[11px] text-slate-500 mt-2">${validTemps.length === 0 ? 'Toàn bộ mất kết nối' : validTemps.length < 6 ? 'S4 đang báo lỗi đầu dò' : '6 đầu dò PT100 ổn định'}</p>
          </div>
          <div class="card-surface kpi-card p-4 col-span-2 md:col-span-1">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-semibold text-slate-500">Kịch bản đang chạy</span>
            </div>
            <div class="text-base sm:text-lg font-extrabold text-[#0d2b4e] mt-2.5 leading-snug">${scObj.label}</div>
            <p class="text-[11px] text-slate-500 mt-1.5">${scObj.shortBadge}</p>
          </div>
        `;
      }
    }

    const tempPins = SENSORS.map(s => {
      const aff = isSensorAffected(s.id);
      const isSel = appState.selectedSensorId === s.id;
      const ldx = s.labelDx !== undefined ? s.labelDx : 14;
      const ldy = s.labelDy !== undefined ? s.labelDy : -18;

      if (aff.lost) {
        return `
          <g class="sensor-pin ${isSel ? 'selected' : ''}" data-select-sensor="${s.id}" transform="translate(${s.x}, ${s.y})">
            <circle cx="0" cy="0" r="22" fill="transparent" />
            <circle cx="0" cy="0" r="${isSel ? 17 : 13}" fill="#64748b" fill-opacity="0.28" />
            <circle cx="0" cy="0" r="10.5" fill="#475569" stroke="#fca5a5" stroke-width="2.4" stroke-dasharray="3,2" />
            <text x="0" y="3.5" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${s.id}</text>
            <g transform="translate(${ldx}, ${ldy})">
              <rect x="0" y="0" width="66" height="19" rx="5" fill="#7f1d1d" fill-opacity="0.95" stroke="#fca5a5" stroke-width="${isSel ? 2 : 1.2}" />
              <text x="33" y="13" text-anchor="middle" font-size="8.5" font-weight="800" fill="#fef2f2">-- (LỖI)</text>
            </g>
          </g>
        `;
      }

      const val = getSimulatedSensorTemp(v, s.id);
      const isOverDemo = val > presState.thresholdTemp;
      const hex = isOverDemo
        ? (presState.exceedMinutes >= presState.thresholdMinutes ? '#dc2626' : '#d97706')
        : (typeof classifyTemp === 'function' ? classifyTemp(val, v.minTemp, v.maxTemp).hex : '#10b981');

      return `
        <g class="sensor-pin ${isSel ? 'selected' : ''}" data-select-sensor="${s.id}" transform="translate(${s.x}, ${s.y})">
          <circle cx="0" cy="0" r="22" fill="transparent" />
          <circle cx="0" cy="0" r="${isSel ? 17 : 13}" fill="${hex}" fill-opacity="0.24" />
          <circle cx="0" cy="0" r="10.5" fill="${hex}" stroke="#ffffff" stroke-width="2.2" />
          <text x="0" y="3.5" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${s.id}</text>
          <g transform="translate(${ldx}, ${ldy})">
            <rect x="0" y="0" width="56" height="19" rx="5" fill="${isOverDemo ? '#991b1b' : '#0f2942'}" fill-opacity="0.94" stroke="${isSel ? '#38bdf8' : '#334155'}" stroke-width="${isSel ? 2 : 1}" />
            <text x="28" y="13" text-anchor="middle" font-size="9.5" font-weight="700" fill="#ffffff">${val.toFixed(1)}°C</text>
          </g>
        </g>
      `;
    }).join('');

    const gasAff = isSensorAffected('G1');
    const isGasSel = appState.selectedSensorId === 'G1';
    const gdx = GAS_SENSOR.labelDx !== undefined ? GAS_SENSOR.labelDx : -34;
    const gdy = GAS_SENSOR.labelDy !== undefined ? GAS_SENSOR.labelDy : -34;
    const nh3Val = typeof getReadingNh3 === 'function' ? getReadingNh3(latest) : (latest.nh3Ppm || 8.5);
    const nh3PinLabel = (nh3Val >= 25 || presState.scenario === 's4_hot') ? 'Đang tăng' : 'Ổn định';
    const gasPin = gasAff.lost
      ? `
        <g class="sensor-pin ${isGasSel ? 'selected' : ''}" data-select-sensor="G1" transform="translate(${GAS_SENSOR.x}, ${GAS_SENSOR.y})">
          <circle cx="0" cy="0" r="23" fill="transparent" />
          <circle cx="0" cy="0" r="11" fill="#475569" stroke="#fca5a5" stroke-width="2.2" stroke-dasharray="3,2" />
          <text x="0" y="3.2" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">NH₃</text>
          <g transform="translate(${gdx}, ${gdy})">
            <rect x="0" y="0" width="76" height="19" rx="5" fill="#7f1d1d" fill-opacity="0.95" stroke="#fca5a5" stroke-width="1.2" />
            <text x="38" y="13" text-anchor="middle" font-size="8.5" font-weight="800" fill="#fef2f2">Mất kết nối</text>
          </g>
        </g>
      `
      : `
        <g class="sensor-pin ${isGasSel ? 'selected' : ''}" data-select-sensor="G1" transform="translate(${GAS_SENSOR.x}, ${GAS_SENSOR.y})">
          <circle cx="0" cy="0" r="23" fill="transparent" />
          <circle cx="0" cy="0" r="${isGasSel ? 18 : 14}" fill="#8b5cf6" fill-opacity="0.25" />
          <circle cx="0" cy="0" r="11" fill="#7c3aed" stroke="#ffffff" stroke-width="2.2" />
          <text x="0" y="3.2" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">NH₃</text>
          <g transform="translate(${gdx}, ${gdy})">
            <rect x="0" y="0" width="70" height="19" rx="5" fill="#1e1b4b" fill-opacity="0.94" stroke="${isGasSel ? '#a78bfa' : '#7c3aed'}" stroke-width="${isGasSel ? 2 : 1.2}" />
            <text x="35" y="13" text-anchor="middle" font-size="9" font-weight="700" fill="#ffffff">${nh3PinLabel}</text>
          </g>
        </g>
      `;

    pinLayer.innerHTML = tempPins;
    syncInspectorWithSimulator();
  }

  function syncInspectorWithSimulator() {
    const v = typeof getSelectedVoyage === 'function' ? getSelectedVoyage() : null;
    if (!v || typeof appState === 'undefined') return;
    const sid = appState.selectedSensorId || 'S3';
    const aff = isSensorAffected(sid);
    const tempEl = document.getElementById('inspectorTemp');
    const badgeEl = document.getElementById('inspectorBadge');
    const deltaEl = document.getElementById('inspectorDelta');
    const specsEl = document.getElementById('inspectorSpecs');

    if (aff.lost) {
      if (tempEl) tempEl.innerHTML = `<span class="text-rose-700 font-mono">--</span>`;
      if (badgeEl) {
        badgeEl.textContent = aff.code;
        badgeEl.className = 'px-2.5 py-0.5 rounded-full text-xs font-extrabold border bg-rose-100 text-rose-800 border-rose-300';
      }
      if (deltaEl) {
        deltaEl.textContent = 'Không hiển thị số cũ như số mới';
        deltaEl.className = 'text-xs font-bold mt-1 text-rose-700';
      }
      if (specsEl) {
        specsEl.insertAdjacentHTML('afterbegin', `
          <div class="p-2 mb-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-800">${aff.detail}</div>
        `);
      }
    } else if (sid === 'G1') {
      const latest = v.readings[v.readings.length - 1];
      const nh3Val = typeof getReadingNh3 === 'function' ? getReadingNh3(latest) : 8.5;
      const trend = (nh3Val >= 25 || presState.scenario === 's4_hot') ? 'Đang tăng (thử nghiệm)' : 'Ổn định (thử nghiệm)';
      if (tempEl) tempEl.innerHTML = `<span class="text-base sm:text-lg font-extrabold text-slate-900">NH₃: ${trend}</span>`;
      if (deltaEl) {
        deltaEl.textContent = 'Chỉ tham khảo xu hướng khí · Không hiển thị ppm kết luận chất lượng cá';
        deltaEl.className = 'text-xs font-semibold mt-1 text-slate-600';
      }
    } else if (sid === 'S4' && presState.scenario === 's4_hot') {
      const val = getSimulatedSensorTemp(v, 'S4');
      const isRed = presState.exceedMinutes >= presState.thresholdMinutes;
      if (tempEl) tempEl.innerHTML = `<span class="text-rose-700">${val.toFixed(1)}<span class="text-base ml-0.5">°C</span></span>`;
      if (badgeEl) {
        badgeEl.textContent = isRed ? 'Báo động đỏ' : 'Vượt ngưỡng (đang đếm)';
        badgeEl.className = `px-2.5 py-0.5 rounded-full text-xs font-extrabold border ${isRed ? 'bg-rose-600 text-white border-rose-700' : 'bg-amber-100 text-amber-900 border-amber-300'}`;
      }
      if (deltaEl) {
        deltaEl.textContent = `Vượt ngưỡng ví dụ ${presState.thresholdTemp.toFixed(1)}°C (${presState.exceedMinutes}/${presState.thresholdMinutes} phút) · Dữ liệu mô phỏng`;
        deltaEl.className = 'text-xs font-bold mt-1 text-rose-700';
      }
    }
  }

  function refreshAllSyncedViews() {
    try {
      localStorage.setItem('tunahold_care_sim_state_v1', JSON.stringify({
        scenario: presState.scenario,
        thresholdTemp: presState.thresholdTemp,
        exceedMinutes: presState.exceedMinutes,
        updatedAt: Date.now()
      }));
    } catch (e) {}
    if (presState.scenario === 'normal' && typeof window.renderOverviewTab === 'function' && typeof appState !== 'undefined' && appState.activeTab === 'overview') {
      window.renderOverviewTab();
    } else {
      renderSimControlPanel();
      syncOverviewWithSimulator();
      syncHold2DWithSimulator();
    }
    if (typeof window.updateVessel3DSensors === 'function') {
      window.updateVessel3DSensors();
    }
  }

  // Expose unified simulation source of truth for 3D model, cabinet screen, 2D map, and charts
  window.TunaHoldSim = {
    getState: () => presState,
    isSensorAffected,
    getSimulatedSensorTemp,
    applyScenario,
    refreshAllSyncedViews
  };

  /* ==================== 11. OFFLINE LEAFLET FALLBACK & DEMO LABELS ==================== */
  function patchOfflineMapFallback() {
    if (typeof L === 'undefined') return;
    const origInit = window.initOrUpdateMap;
    if (typeof origInit !== 'function' || origInit._offlinePatched) return;

    window.initOrUpdateMap = function (v, preset) {
      origInit.call(this, v, preset);
      if (typeof leafletMap !== 'undefined' && leafletMap && !leafletMap._offlineGridAdded) {
        leafletMap._offlineGridAdded = true;
        // Clean ocean-blue canvas background + offline coordinate grid so map looks sharp with 0 Internet
        const mapEl = document.getElementById('vesselMap');
        if (mapEl) {
          mapEl.style.background = 'linear-gradient(180deg, #dbeafe 0%, #bae6fd 45%, #93c5fd 100%)';
        }
        // Add subtle graticule lines for Vietnam East Sea (Biển Đông)
        const gridGroup = L.layerGroup();
        for (let lat = 6; lat <= 18; lat += 2) {
          L.polyline([[lat, 104], [lat, 120]], { color: '#0369a1', weight: 0.7, opacity: 0.25, dashArray: '4,4' }).addTo(gridGroup);
        }
        for (let lng = 106; lng <= 118; lng += 2) {
          L.polyline([[6, lng], [18, lng]], { color: '#0369a1', weight: 0.7, opacity: 0.25, dashArray: '4,4' }).addTo(gridGroup);
        }
        gridGroup.addTo(leafletMap);

        // Add subtle offline + simulated-data watermark control
        const badge = L.control({ position: 'bottomleft' });
        badge.onAdd = function () {
          const div = L.DomUtil.create('div', 'px-2.5 py-1 rounded-lg bg-white/90 border border-slate-300 text-[10.5px] font-bold text-slate-700 shadow-sm');
          div.innerHTML = 'Dữ liệu mô phỏng · Hải đồ hoạt động cả khi không có Internet';
          return div;
        };
        badge.addTo(leafletMap);
      }
    };
    window.initOrUpdateMap._offlinePatched = true;
  }

  function ensureDemoVoyageSelected() {
    if (typeof appState === 'undefined') return;
    if (!appState.selectedVoyageId && appState.voyages && appState.voyages.length > 0) {
      if (typeof openVoyageDetail === 'function') {
        openVoyageDetail(appState.voyages[0].id, 'overview');
      }
    }
  }

  function patchExistingRenderers() {
    if (typeof window.renderOverviewTab === 'function' && !window.renderOverviewTab._presPatched) {
      const origOverview = window.renderOverviewTab;
      window.renderOverviewTab = function () {
        origOverview.apply(this, arguments);
        renderSimControlPanel();
        syncOverviewWithSimulator();
      };
      window.renderOverviewTab._presPatched = true;
    }

    if (typeof window.renderHoldLayoutTab === 'function' && !window.renderHoldLayoutTab._presPatched) {
      const origLayout = window.renderHoldLayoutTab;
      window.renderHoldLayoutTab = function () {
        origLayout.apply(this, arguments);
        syncHold2DWithSimulator();
      };
      window.renderHoldLayoutTab._presPatched = true;
    }

    if (typeof window.renderSensorInspector === 'function' && !window.renderSensorInspector._presPatched) {
      const origInspector = window.renderSensorInspector;
      window.renderSensorInspector = function () {
        origInspector.apply(this, arguments);
        syncInspectorWithSimulator();
      };
      window.renderSensorInspector._presPatched = true;
    }

    if (typeof window.openVoyageDetail === 'function' && !window.openVoyageDetail._presPatched) {
      const origOpen = window.openVoyageDetail;
      window.openVoyageDetail = function () {
        origOpen.apply(this, arguments);
        switchPresView('monitor');
        renderSimControlPanel();
      };
      window.openVoyageDetail._presPatched = true;
    }

    if (typeof window.openColdChainReport === 'function' && !window.openColdChainReport._presPatched) {
      const origRpt = window.openColdChainReport;
      window.openColdChainReport = function () {
        origRpt.apply(this, arguments);
        const rpt = document.getElementById('printReportContent');
        if (rpt && !rpt.querySelector('#rptSimDisclaimer')) {
          const note = document.createElement('div');
          note.id = 'rptSimDisclaimer';
          note.className = 'p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-950 text-center';
          note.textContent = 'LƯU Ý: DỮ LIỆU MÔ PHỎNG — Bản minh họa mô hình đề xuất phục vụ thuyết trình, không phải chứng nhận của tàu thực tế.';
          rpt.prepend(note);
        }
      };
      window.openColdChainReport._presPatched = true;
    }
  }

  /* ==================== 12. BOOTSTRAP ==================== */
  function initPresentationSuite() {
    patchOfflineMapFallback();
    patchExistingRenderers();

    // Wire Presentation Nav Bar
    document.querySelectorAll('#presentationNavBar .pres-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.presView;
        if (target === 'monitor') ensureDemoVoyageSelected();
        switchPresView(target);
      });
    });

    // Wire 1-Click Presentation Mode Entry on Login Screen
    const btnQuick = document.getElementById('btnQuickPresentation');
    if (btnQuick) {
      btnQuick.addEventListener('click', () => {
        const demoUser = (typeof DEFAULT_USERS !== 'undefined' && DEFAULT_USERS[0])
          ? DEFAULT_USERS[0]
          : { username: 'admin', fullName: 'SV Thuyết trình NTU', role: 'Chế độ Thuyết trình' };
        if (typeof setActiveSession === 'function') setActiveSession(demoUser, true);
        if (typeof enterAuthenticatedApp === 'function') enterAuthenticatedApp();
        setTimeout(() => {
          ensureDemoVoyageSelected();
          switchPresView('monitor');
          renderSimControlPanel();
        }, 50);
      });
    }

    // Wire Quick Resolve button on red banner to also reset presentation sustained timer
    const btnResolve = document.getElementById('btnQuickResolveAlarm');
    if (btnResolve) {
      btnResolve.addEventListener('click', () => {
        stopFastForward();
        presState.scenario = 'normal';
        presState.exceedMinutes = 0;
        presState.redAlarmTriggered = false;
        dismissPresentationRedBanner();
        refreshAllSyncedViews();
      });
    }

    // If user already logged in via session, render sim panel when detail view is open
    if (typeof appState !== 'undefined' && appState.selectedVoyageId) {
      renderSimControlPanel();
    }

    if (window.lucide) lucide.createIcons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(initPresentationSuite, 60));
  } else {
    setTimeout(initPresentationSuite, 60);
  }
})();
