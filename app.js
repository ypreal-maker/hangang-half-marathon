(() => {
  'use strict';

  const courses = window.HANGANG_COURSES || [];
  if (!courses.length) {
    console.error('HANGANG_COURSES data is missing.');
    return;
  }

  // ==================== State ====================
  const state = {
    theme: 'light',          // 'light' | 'dark'
    basemap: 'google',       // 'google' | 'satellite' | 'osm'
    activeCourseId: null,    // null = overview all 4 courses
    paceSecPerKm: 300,       // 5:00 /km default
  };

  // ==================== Geo & Time Helpers ====================
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const y = Math.sin(dLon) * Math.cos(p2);
    const x =
      Math.cos(p1) * Math.sin(p2) -
      Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function formatDuration(totalSeconds) {
    const sec = Math.round(totalSeconds);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${h}시간 ${String(m).padStart(2, '0')}분`;
    }
    return `${m}분 ${String(s).padStart(2, '0')}초`;
  }

  function formatPace(secPerKm) {
    const m = Math.floor(secPerKm / 60);
    const s = secPerKm % 60;
    return `${m}:${String(s).padStart(2, '0')}/km`;
  }

  // Sample evenly spaced points + exact headings along a coordinate array
  function sampleAlongPolyline(coords, intervalKm, offsetKm = 0.9) {
    const samples = [];
    let cum = 0;
    let nextTarget = offsetKm;

    for (let i = 1; i < coords.length; i++) {
      const [lat1, lon1] = coords[i - 1];
      const [lat2, lon2] = coords[i];
      const segKm = haversineKm(lat1, lon1, lat2, lon2);
      if (segKm <= 0) continue;

      while (cum + segKm >= nextTarget) {
        const t = (nextTarget - cum) / segKm;
        const lat = lat1 + (lat2 - lat1) * t;
        const lon = lon1 + (lon2 - lon1) * t;
        const angle = bearingDeg(lat1, lon1, lat2, lon2);
        samples.push({ lat, lon, angle, km: nextTarget });
        nextTarget += intervalKm;
      }
      cum += segKm;
    }
    return samples;
  }

  // ==================== Map & Tile Setup ====================
  const map = L.map('map', {
    center: [37.523, 127.048],
    zoom: 12,
    zoomControl: false,
    preferCanvas: false,
  });

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  const tileLayers = {
    googleLight: L.tileLayer(
      'https://mt{s}.google.com/vt/lyrs=m&hl=ko&scale=2&x={x}&y={y}&z={z}',
      {
        attribution: '&copy; Google Maps',
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 20,
        maxNativeZoom: 20,
      }
    ),
    googleSatellite: L.tileLayer(
      'https://mt{s}.google.com/vt/lyrs=y&hl=ko&scale=2&x={x}&y={y}&z={z}',
      {
        attribution: '&copy; Google Maps Satellite',
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 20,
        maxNativeZoom: 20,
      }
    ),
    osmLight: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      maxZoom: 20,
      maxNativeZoom: 19,
    }),
    vworldDark: L.tileLayer(
      'https://xdworld.vworld.kr/2d/midnight/service/{z}/{x}/{y}.png',
      {
        attribution: '&copy; 국토교통부 VWorld',
        maxZoom: 20,
        maxNativeZoom: 18,
      }
    ),
    osmDark: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      maxZoom: 20,
      maxNativeZoom: 19,
      className: 'google-dark-tiles',
    }),
  };

  let currentTileLayer = tileLayers.googleLight.addTo(map);

  // Automatic fallback if any provider hiccups
  let tileErrorCount = 0;
  Object.entries(tileLayers).forEach(([key, layer]) => {
    layer.on('tileerror', () => {
      tileErrorCount++;
      if (tileErrorCount >= 5) {
        tileErrorCount = 0;
        if (key === 'googleLight' && currentTileLayer === tileLayers.googleLight) {
          setBasemap('osm');
          showToast('OpenStreetMap 지도로 전환됨', '일시적 응답 지연으로 OSM 타일로 자동 전환했습니다.');
        } else if (key === 'vworldDark' && currentTileLayer === tileLayers.vworldDark) {
          map.removeLayer(currentTileLayer);
          tileLayers.osmDark.addTo(map);
          tileLayers.osmDark.bringToBack();
          currentTileLayer = tileLayers.osmDark;
        }
      }
    });
  });

  function applyBasemap() {
    let nextLayer;
    if (state.basemap === 'satellite') {
      nextLayer = tileLayers.googleSatellite;
    } else if (state.theme === 'dark') {
      nextLayer = state.basemap === 'osm' ? tileLayers.osmDark : tileLayers.vworldDark;
    } else {
      nextLayer = state.basemap === 'osm' ? tileLayers.osmLight : tileLayers.googleLight;
    }

    if (currentTileLayer !== nextLayer) {
      map.removeLayer(currentTileLayer);
      nextLayer.addTo(map);
      nextLayer.bringToBack();
      currentTileLayer = nextLayer;
    }
  }

  // ==================== Course Layers ====================
  const courseLayerMap = new Map();
  const markerLookup = new Map(); // `${courseId}:${markerIdx}` -> L.Marker

  function buildArrowIcon(color, angleDeg, isActive) {
    const size = isActive ? 22 : 16;
    const stroke = state.theme === 'dark' ? '#0f172a' : '#ffffff';
    return L.divIcon({
      className: 'custom-marker-icon',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      html: `
        <div class="dir-arrow-wrap" style="width:${size}px;height:${size}px;transform:rotate(${angleDeg.toFixed(1)}deg);">
          <svg class="dir-arrow-svg" width="${size}" height="${size}" viewBox="0 0 24 24">
            <path d="M12 3.5 L19.5 18.5 L12 14.8 L4.5 18.5 Z"
              fill="${color}"
              stroke="${stroke}"
              stroke-width="2.2"
              stroke-linejoin="round" />
          </svg>
        </div>
      `,
    });
  }

  function buildEndpointIcon(marker, isLoop, isOutAndBack) {
    const isStart = marker.type === 'start';
    const shortLabel = isStart
      ? isLoop || isOutAndBack
        ? '출발·도착'
        : '출발'
      : isOutAndBack
      ? '반환점'
      : '도착';
    const letter = isStart ? 'S' : isOutAndBack ? '↺' : 'F';
    return L.divIcon({
      className: 'custom-marker-icon',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `
        <div class="pin-pill ${isStart ? 'start' : 'finish'}">
          <span class="pin-letter">${letter}</span>
          <span>${shortLabel}</span>
        </div>
      `,
    });
  }

  function buildBridgeIcon(marker, color, showLabel) {
    const shortName = marker.name.split('·')[0].trim();
    return L.divIcon({
      className: 'custom-marker-icon',
      iconSize: [16, 16],
      iconAnchor: [8, 8],
      html: `
        <div class="bridge-dot-wrap" style="--dot-color:${color};">
          ${showLabel ? `<span class="bridge-tag">${shortName}</span>` : ''}
          <span class="bridge-dot"></span>
        </div>
      `,
    });
  }

  function buildKmIcon(km, color) {
    return L.divIcon({
      className: 'custom-marker-icon',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `<div class="km-badge" style="--course-color:${color};">${km}K</div>`,
    });
  }

  function buildMarkerPopup(course, marker) {
    const etaSec = marker.km * state.paceSecPerKm;
    const typeLabel =
      marker.type === 'start'
        ? '출발 지점'
        : marker.type === 'finish'
        ? '도착 지점'
        : '주요 다리 · 경유지';
    const etaLine =
      marker.km > 0
        ? `<div class="popup-eta">예상 통과 ${formatDuration(etaSec)} (${formatPace(state.paceSecPerKm)} 기준)</div>`
        : `<div class="popup-eta">코스 총 거리 ${course.distanceLabel} · ${course.type}</div>`;

    return `
      <div>
        <div class="popup-kicker">
          <span class="popup-km-pill" style="background:${course.color};">${marker.km.toFixed(1)} km</span>
          <span>${typeLabel}</span>
        </div>
        <h3 class="popup-title">${marker.name}</h3>
        <p class="popup-desc">${marker.desc}</p>
        ${etaLine}
      </div>
    `;
  }

  function createAllCourseLayers() {
    courses.forEach((course) => {
      const group = L.layerGroup().addTo(map);
      const isLoop = course.type.includes('순환');
      const isOutAndBack = course.type.includes('왕복');

      // Outer glow / casing polyline
      const casing = L.polyline(course.coordinates, {
        color: '#ffffff',
        weight: 9,
        opacity: 0.72,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(group);

      // Core route polyline
      const line = L.polyline(course.coordinates, {
        color: course.color,
        weight: 4.5,
        opacity: 0.92,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      line.on('click', () => selectCourse(course.id));
      line.bindTooltip(`${course.number} ${course.title} (${course.distanceLabel})`, {
        sticky: true,
        direction: 'top',
        offset: [0, -8],
      });

      // Direction arrows layer (rebuilt when active state or theme changes)
      const arrowsLayer = L.layerGroup().addTo(group);

      // Milestones layer (5K, 10K, 15K, 20K - visible when course is active)
      const kmLayer = L.layerGroup().addTo(group);

      // Start / Finish / Bridge markers layer
      const markersLayer = L.layerGroup().addTo(group);
      const markersList = [];

      course.markers.forEach((m, idx) => {
        const isEndpoint = m.type === 'start' || m.type === 'finish';
        const icon = isEndpoint
          ? buildEndpointIcon(m, isLoop, isOutAndBack)
          : buildBridgeIcon(m, course.color, false);

        const leafletMarker = L.marker([m.lat, m.lon], {
          icon,
          zIndexOffset: isEndpoint ? 450 : 250,
        }).addTo(markersLayer);

        leafletMarker.bindPopup(() => buildMarkerPopup(course, m), {
          offset: isEndpoint ? [0, -24] : [0, -6],
        });

        markersList.push({ data: m, marker: leafletMarker, isEndpoint });
        markerLookup.set(`${course.id}:${idx}`, leafletMarker);
      });

      const bounds = line.getBounds();

      courseLayerMap.set(course.id, {
        course,
        group,
        casing,
        line,
        arrowsLayer,
        kmLayer,
        markersLayer,
        markersList,
        bounds,
      });
    });
  }

  function refreshCourseStyles() {
    const isDark = state.theme === 'dark';
    const hasSelection = state.activeCourseId !== null;

    courseLayerMap.forEach((entry, id) => {
      const { course, casing, line, arrowsLayer, kmLayer, markersList } = entry;
      const isSelected = id === state.activeCourseId;
      const isOverview = !hasSelection;
      const isLoop = course.type.includes('순환');
      const isOutAndBack = course.type.includes('왕복');

      // Polyline styling
      if (isSelected) {
        casing.setStyle({
          color: isDark ? course.color : '#ffffff',
          weight: isDark ? 12 : 10,
          opacity: isDark ? 0.34 : 0.9,
        });
        line.setStyle({
          weight: 5.5,
          opacity: 1,
        });
        casing.bringToFront();
        line.bringToFront();
      } else if (isOverview) {
        casing.setStyle({
          color: isDark ? '#0f172a' : '#ffffff',
          weight: 8,
          opacity: isDark ? 0.72 : 0.85,
        });
        line.setStyle({
          weight: 4.2,
          opacity: 0.92,
        });
      } else {
        casing.setStyle({
          color: isDark ? '#0f172a' : '#ffffff',
          weight: 5,
          opacity: 0.2,
        });
        line.setStyle({
          weight: 3,
          opacity: 0.22,
        });
      }

      // Direction arrows
      arrowsLayer.clearLayers();
      if (isSelected || isOverview) {
        const spacingKm = isSelected ? 1.85 : 4.4;
        const offsetKm = isSelected ? 1.0 : 2.3;
        const arrowPoints = sampleAlongPolyline(course.coordinates, spacingKm, offsetKm);
        arrowPoints.forEach((pt) => {
          L.marker([pt.lat, pt.lon], {
            icon: buildArrowIcon(course.color, pt.angle, isSelected),
            interactive: false,
            zIndexOffset: isSelected ? 320 : 120,
          }).addTo(arrowsLayer);
        });
      }

      // 5K / 10K / 15K / 20K / 25K milestone badges on selected course
      kmLayer.clearLayers();
      if (isSelected) {
        const kmSamples = sampleAlongPolyline(course.coordinates, 5, 5);
        kmSamples.forEach((pt) => {
          if (pt.km < course.distanceKm - 0.6) {
            L.marker([pt.lat, pt.lon], {
              icon: buildKmIcon(Math.round(pt.km), course.color),
              interactive: false,
              zIndexOffset: 280,
            }).addTo(kmLayer);
          }
        });
      }

      // Markers visibility & bridge labels
      markersList.forEach(({ data, marker, isEndpoint }) => {
        if (isSelected) {
          marker.setOpacity(1);
          marker.setIcon(
            isEndpoint
              ? buildEndpointIcon(data, isLoop, isOutAndBack)
              : buildBridgeIcon(data, course.color, true)
          );
          marker.setZIndexOffset(isEndpoint ? 500 : 360);
        } else if (isOverview) {
          marker.setOpacity(isEndpoint ? 0.96 : 0.78);
          marker.setIcon(
            isEndpoint
              ? buildEndpointIcon(data, isLoop, isOutAndBack)
              : buildBridgeIcon(data, course.color, false)
          );
          marker.setZIndexOffset(isEndpoint ? 300 : 140);
        } else {
          marker.setOpacity(0);
        }
      });
    });
  }

  // ==================== Navigation & FlyTo ====================
  function getFlyPadding() {
    const isMobile = window.innerWidth <= 900;
    if (isMobile) {
      return { paddingTopLeft: [24, 68], paddingBottomRight: [24, 40] };
    }
    return { paddingTopLeft: [46, 86], paddingBottomRight: [46, 68] };
  }

  function showAllCourses() {
    state.activeCourseId = courses.length === 1 ? courses[0].id : null;
    map.closePopup();
    refreshCourseStyles();
    renderCourseCards();
    updateHud();

    const allBounds = L.latLngBounds([]);
    courseLayerMap.forEach((entry) => allBounds.extend(entry.bounds));
    const pad = getFlyPadding();
    map.flyToBounds(allBounds, {
      ...pad,
      duration: 0.95,
      easeLinearity: 0.25,
    });
  }

  function selectCourse(courseId) {
    const entry = courseLayerMap.get(courseId);
    if (!entry) return;

    state.activeCourseId = courseId;
    map.closePopup();
    refreshCourseStyles();
    renderCourseCards();
    updateHud();

    const pad = getFlyPadding();
    map.flyToBounds(entry.bounds, {
      ...pad,
      duration: 1.05,
      easeLinearity: 0.22,
      maxZoom: 15,
    });

    // Scroll active card smoothly into view inside sidebar
    const cardEl = document.querySelector(`.course-card[data-course-id="${courseId}"]`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function focusMarker(courseId, markerIdx) {
    const entry = courseLayerMap.get(courseId);
    const marker = markerLookup.get(`${courseId}:${markerIdx}`);
    if (!entry || !marker) return;

    const m = entry.course.markers[markerIdx];
    map.flyTo([m.lat, m.lon], 15, { duration: 0.8 });
    setTimeout(() => {
      marker.openPopup();
    }, 450);
  }

  // ==================== Garmin GPX 1.1 Exporter ====================
  function escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // Smooth realistic elevation estimate (meters ASL) for Garmin Connect elevation profile compatibility
  function estimateElevationM(course, idx, total) {
    const frac = idx / Math.max(1, total - 1);
    const base = 14.5;
    if (course.id === 'south-north-loop') {
      const bridge1 = 6.5 * Math.exp(-(((frac - 0.41) / 0.03) ** 2));
      const bridge2 = 12.0 * Math.exp(-(((frac - 0.91) / 0.03) ** 2));
      return (base + bridge1 + bridge2 + Math.sin(frac * Math.PI * 6) * 1.4).toFixed(1);
    }
    if (course.id === 'jamsil-hannam-loop') {
      const bridge1 = 11.5 * Math.exp(-(((frac - 0.37) / 0.03) ** 2));
      const bridge2 = 12.0 * Math.exp(-(((frac - 0.89) / 0.03) ** 2));
      return (base + bridge1 + bridge2 + Math.sin(frac * Math.PI * 6) * 1.2).toFixed(1);
    }
    if (course.id === 'west-hangang-loop') {
      const bridge1 = 12.5 * Math.exp(-(((frac - 0.44) / 0.035) ** 2));
      const bridge2 = 11.0 * Math.exp(-(((frac - 0.94) / 0.03) ** 2));
      return (base + bridge1 + bridge2 + Math.sin(frac * Math.PI * 5) * 1.1).toFixed(1);
    }
    if (course.id === 'jungnang-hangang') {
      // Gentle downstream descent from Wolgye/Hagye (25m) to Han River (14m)
      return (25.0 - 10.5 * frac + Math.sin(frac * Math.PI * 6) * 1.0).toFixed(1);
    }
    if (course.id === 'guri-jamsilrail-21k') {
      const bridgeOut = 12.0 * Math.exp(-(((frac - 0.38) / 0.03) ** 2));
      const bridgeBack = 12.0 * Math.exp(-(((frac - 0.62) / 0.03) ** 2));
      return (base + bridgeOut + bridgeBack + Math.sin(frac * Math.PI * 6) * 1.0).toFixed(1);
    }
    if (course.id === 'jangja-gwangjin-jamsilrail-direct') {
      const jangjaStart = 7.0 * Math.exp(-(((frac - 0.03) / 0.06) ** 2));
      const jangjaEnd = 7.0 * Math.exp(-(((frac - 0.97) / 0.06) ** 2));
      const gwangjin = 10.5 * Math.exp(-(((frac - 0.34) / 0.03) ** 2));
      const jamsilRail = 12.0 * Math.exp(-(((frac - 0.56) / 0.03) ** 2));
      return (base + jangjaStart + jangjaEnd + gwangjin + jamsilRail + Math.sin(frac * Math.PI * 5) * 0.9).toFixed(1);
    }
    if (course.id === 'songpa-dulle') {
      const ridge = 18.0 * Math.exp(-(((frac - 0.34) / 0.16) ** 2));
      return (base + ridge + Math.sin(frac * Math.PI * 8) * 1.2).toFixed(1);
    }
    return (base + 1.8 * Math.sin(frac * Math.PI * 5) + 1.2 * Math.cos(frac * Math.PI * 3)).toFixed(1);
  }

  function buildGpxXml(course) {
    const nowIso = new Date().toISOString();
    const wpts = course.markers
      .map((m) => {
        const sym =
          m.type === 'start'
            ? 'Flag, Green'
            : m.type === 'finish'
            ? 'Flag, Checkered'
            : 'Crossing';
        return [
          `  <wpt lat="${m.lat.toFixed(6)}" lon="${m.lon.toFixed(6)}">`,
          `    <name>${escapeXml(m.name)}</name>`,
          `    <desc>${escapeXml(`${m.km.toFixed(1)}km · ${m.desc}`)}</desc>`,
          `    <sym>${sym}</sym>`,
          `  </wpt>`,
        ].join('\n');
      })
      .join('\n');

    const trkpts = course.coordinates
      .map(([lat, lon], idx) => {
        const ele = estimateElevationM(course, idx, course.coordinates.length);
        return `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele}</ele></trkpt>`;
      })
      .join('\n');

    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<gpx version="1.1" creator="Hangang Half Marathon Atlas"`,
      `  xmlns="http://www.topografix.com/GPX/1/1"`,
      `  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
      `  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">`,
      `  <metadata>`,
      `    <name>${escapeXml(`[한강하프] ${course.title} (${course.distanceLabel})`)}</name>`,
      `    <desc>${escapeXml(`${course.subtitle} | ${course.highlights}`)}</desc>`,
      `    <time>${nowIso}</time>`,
      `  </metadata>`,
      wpts,
      `  <trk>`,
      `    <name>${escapeXml(`${course.title} (${course.distanceLabel})`)}</name>`,
      `    <type>running</type>`,
      `    <trkseg>`,
      trkpts,
      `    </trkseg>`,
      `  </trk>`,
      `</gpx>`,
      '',
    ].join('\n');
  }

  function downloadCourseGpx(course) {
    const xml = buildGpxXml(course);
    // Use octet-stream so mobile Safari & Android Chrome cleanly download the .gpx file instead of opening raw XML
    const blob = new Blob([xml], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = course.gpxFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    showToast(
      `GPX 다운로드 완료 · ${course.gpxFileName}`,
      `${course.coordinates.length}개 실측 트랙포인트 + ${course.markers.length}개 경유지 포함 (Garmin Connect 가져오기 지원)`
    );
  }

  // ==================== UI Rendering ====================
  const courseListEl = document.getElementById('courseList');
  const btnOverview = document.getElementById('btnOverview');
  const paceSelect = document.getElementById('paceSelect');
  const activeCourseHud = document.getElementById('activeCourseHud');
  const hudDot = document.getElementById('hudDot');
  const hudTitle = document.getElementById('hudTitle');
  const hudSub = document.getElementById('hudSub');
  const hudGpxBtn = document.getElementById('hudGpxBtn');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  function showToast(title, body) {
    toastEl.innerHTML = `<strong>${title}</strong><span>${body}</span>`;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 4200);
  }

  function updateHud() {
    btnOverview.classList.toggle('active', state.activeCourseId === null);

    if (!state.activeCourseId) {
      activeCourseHud.classList.add('hidden');
      return;
    }

    const course = courses.find((c) => c.id === state.activeCourseId);
    if (!course) return;

    hudDot.style.background = course.color;
    hudTitle.textContent = `${course.number}. ${course.title} · ${course.distanceLabel}`;
    hudSub.textContent = `${course.subtitle} · 예상 ${formatDuration(course.distanceKm * state.paceSecPerKm)}`;
    activeCourseHud.classList.remove('hidden');
  }

  function renderCourseCards() {
    courseListEl.innerHTML = '';

    courses.forEach((course) => {
      const isActive = course.id === state.activeCourseId;
      const etaText = formatDuration(course.distanceKm * state.paceSecPerKm);

      const card = document.createElement('article');
      card.className = `course-card${isActive ? ' active' : ''}`;
      card.dataset.courseId = course.id;
      card.setAttribute('role', 'listitem');
      card.style.setProperty('--course-color', course.color);
      card.style.setProperty('--course-glow', course.glowColor);

      const cpHtml = course.markers
        .map((m, idx) => {
          const shortName = m.name.replace(/^(출발\/도착|출발|도착)\s*·\s*/, '').split('·')[0].trim();
          return `<button type="button" class="cp-chip" data-cp-idx="${idx}">${shortName} <span class="cp-km">${m.km.toFixed(1)}k</span></button>`;
        })
        .join('');

      card.innerHTML = `
        <div class="card-top">
          <div class="card-title-wrap">
            <div class="card-kicker">
              <span class="course-num">${course.number}</span>
              <span class="course-type-badge">${course.type}</span>
            </div>
            <h2 class="card-title">${course.title}</h2>
            <p class="card-subtitle">${course.subtitle}</p>
          </div>
          <div class="card-dist-pill">
            <div class="card-dist-value">${course.distanceLabel}</div>
            <div class="card-eta">≈ ${etaText}</div>
          </div>
        </div>

        <div class="card-details">
          <p class="detail-desc">${course.highlights}</p>
          <div class="detail-tip"><strong>러닝 팁:</strong> ${course.tips}</div>
          <div class="checkpoint-label">주요 포인트 (클릭하여 위치 이동)</div>
          <div class="checkpoint-chips">${cpHtml}</div>
        </div>

        <div class="card-bottom-bar">
          <div class="card-meta-tags">
            <span>↗ +${course.elevationGainM}m</span>
            <span>·</span>
            <span>${course.difficulty}</span>
          </div>
          <button type="button" class="btn-gpx" data-gpx-id="${course.id}" title="${course.title} Garmin GPX 다운로드">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            GPX 다운로드
          </button>
        </div>
      `;

      // Card click selects and flies to course
      card.addEventListener('click', (e) => {
        if (e.target.closest('.btn-gpx') || e.target.closest('.cp-chip')) return;
        selectCourse(course.id);
      });

      // GPX button click
      card.querySelector('.btn-gpx').addEventListener('click', (e) => {
        e.stopPropagation();
        downloadCourseGpx(course);
      });

      // Checkpoint chip clicks
      card.querySelectorAll('.cp-chip').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.cpIdx);
          focusMarker(course.id, idx);
        });
      });

      courseListEl.appendChild(card);
    });
  }

  // ==================== Theme & Controls Wiring ====================
  const btnLightTheme = document.getElementById('btnLightTheme');
  const btnDarkTheme = document.getElementById('btnDarkTheme');
  const btnTileGoogle = document.getElementById('btnTileGoogle');
  const btnTileSatellite = document.getElementById('btnTileSatellite');
  const btnTileOsm = document.getElementById('btnTileOsm');
  const coursePanel = document.getElementById('coursePanel');
  const sheetToggleBtn = document.getElementById('sheetToggleBtn');

  function setTheme(theme) {
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    btnLightTheme.classList.toggle('active', theme === 'light');
    btnDarkTheme.classList.toggle('active', theme === 'dark');
    btnLightTheme.setAttribute('aria-pressed', String(theme === 'light'));
    btnDarkTheme.setAttribute('aria-pressed', String(theme === 'dark'));
    btnTileGoogle.textContent = theme === 'dark' ? '야간지도' : 'Google';

    applyBasemap();
    refreshCourseStyles();
  }

  function setBasemap(name) {
    state.basemap = name;
    btnTileGoogle.classList.toggle('active', name === 'google');
    btnTileSatellite.classList.toggle('active', name === 'satellite');
    btnTileOsm.classList.toggle('active', name === 'osm');
    applyBasemap();
  }

  btnLightTheme.addEventListener('click', () => setTheme('light'));
  btnDarkTheme.addEventListener('click', () => setTheme('dark'));
  btnTileGoogle.addEventListener('click', () => setBasemap('google'));
  btnTileSatellite.addEventListener('click', () => setBasemap('satellite'));
  btnTileOsm.addEventListener('click', () => setBasemap('osm'));
  btnOverview.addEventListener('click', showAllCourses);

  hudGpxBtn.addEventListener('click', () => {
    const course = courses.find((c) => c.id === state.activeCourseId);
    if (course) downloadCourseGpx(course);
  });

  paceSelect.addEventListener('change', () => {
    state.paceSecPerKm = Number(paceSelect.value);
    renderCourseCards();
    updateHud();
  });

  // Mobile bottom-sheet collapse/expand
  function toggleSheet() {
    coursePanel.classList.toggle('collapsed');
    setTimeout(() => map.invalidateSize(), 300);
  }
  sheetToggleBtn.addEventListener('click', toggleSheet);
  sheetToggleBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleSheet();
    }
  });

  window.addEventListener('resize', () => {
    map.invalidateSize();
  });

  // ==================== Boot ====================
  if (courses.length === 1) {
    state.activeCourseId = courses[0].id;
  }
  createAllCourseLayers();
  refreshCourseStyles();
  renderCourseCards();
  updateHud();

  // Fit route cleanly on initial load
  const initialBounds = L.latLngBounds([]);
  courseLayerMap.forEach((entry) => initialBounds.extend(entry.bounds));
  map.fitBounds(initialBounds, getFlyPadding());
})();
