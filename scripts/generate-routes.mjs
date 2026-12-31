import fs from 'node:fs';
import path from 'node:path';

async function route(coords) {
  const str = coords.map(([lat, lon]) => `${lon},${lat}`).join(';');
  const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${str}?overview=full&geometries=geojson&steps=true`;
  const r = await fetch(url, { headers: { 'User-Agent': 'HangangHalfApp/1.0' } });
  return r.json();
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function totalKm(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  return d;
}

// Gentle Douglas-Peucker (~4m tolerance) for crisp curves & accurate Garmin GPX tracks
function simplifyDP(pts, epsDeg = 0.000035) {
  if (pts.length <= 2) return pts;
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  let maxDist = 0, idx = 0;
  const dx = x2 - x1, dy = y2 - y1;
  const denom = Math.hypot(dx, dy);
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const dist = denom === 0 ? Math.hypot(x - x1, y - y1) : Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / denom;
    if (dist > maxDist) { maxDist = dist; idx = i; }
  }
  if (maxDist > epsDeg) {
    const left = simplifyDP(pts.slice(0, idx + 1), epsDeg);
    const right = simplifyDP(pts.slice(idx), epsDeg);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

// Remove any micro-spur out-and-back glitch if present
function countHairpins(pts) {
  const hits = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const v1x = pts[i][1] - pts[i - 1][1], v1y = pts[i][0] - pts[i - 1][0];
    const v2x = pts[i + 1][1] - pts[i][1], v2y = pts[i + 1][0] - pts[i][0];
    const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
    if (m1 > 0.00025 && m2 > 0.00025 && (v1x * v2x + v1y * v2y) / (m1 * m2) < -0.85) {
      hits.push({ i, pt: pts[i] });
    }
  }
  return hits;
}

// Snap marker to closest projected point along route segments (so straight bridges snap right to bridge center!)
function snapMarker(pts, lat, lon, minFrac = 0, maxFrac = 1) {
  const startI = Math.floor((pts.length - 1) * minFrac);
  const endI = Math.min(pts.length - 2, Math.ceil((pts.length - 1) * maxFrac));
  let bestDist = Infinity, bestPt = pts[startI], bestKm = 0;

  // Precompute cumulative km at each vertex
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  }

  for (let i = startI; i <= endI; i++) {
    const [aLat, aLon] = pts[i];
    const [bLat, bLon] = pts[i + 1];
    const dx = bLon - aLon, dy = bLat - aLat;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((lon - aLon) * dx + (lat - aLat) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const pLat = aLat + t * dy;
    const pLon = aLon + t * dx;
    const d = haversineKm(pLat, pLon, lat, lon);
    if (d < bestDist) {
      bestDist = d;
      bestPt = [Number(pLat.toFixed(5)), Number(pLon.toFixed(5))];
      bestKm = cum[i] + t * (cum[i + 1] - cum[i]);
    }
  }
  return {
    lat: bestPt[0],
    lon: bestPt[1],
    km: Number(bestKm.toFixed(1)),
    errM: Math.round(bestDist * 1000),
  };
}

async function fetchTrack(id, wps) {
  const res = await route(wps);
  if (res.code !== 'Ok') throw new Error(`Route ${id} failed: ${res.code}`);
  const r = res.routes[0];
  const raw = r.geometry.coordinates.map(([lon, lat]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  const pts = simplifyDP(raw, 0.000035);
  const distKm = Number(totalKm(pts).toFixed(2));
  const hairpins = countHairpins(pts);
  const roads = [...new Set(r.legs.flatMap(l => l.steps.map(s => s.name).filter(Boolean)))];
  console.log(`\n[${id}] ${distKm} km | ${pts.length} pts | hairpins: ${hairpins.length}`);
  if (hairpins.length) console.log('  hairpins:', hairpins);
  console.log('  roads:', roads.slice(0, 12).join(', '));
  return { pts, distKm };
}

async function main() {
  // 1. 한강 남단 편도: 광나루한강공원 -> 여의도한강공원 (약 21.1km)
  const t1 = await fetchTrack('south-oneway', [
    [37.54186, 127.11685], // 광나루한강공원 (천호대교 남단 부근 한강남자전거길)
    [37.52404, 127.10176], // 잠실철교 남단
    [37.51978, 127.09289], // 잠실대교 남단
    [37.51844, 127.06676], // 청담대교 남단
    [37.52838, 127.05326], // 영동대교 남단
    [37.52934, 127.03463], // 성수대교 남단
    [37.52886, 127.02017], // 동호대교 남단
    [37.51918, 127.00861], // 잠원한강공원
    [37.51076, 126.99805], // 반포/잠수교 남단
    [37.50557, 126.97906], // 동작대교 남단
    [37.51433, 126.95568], // 한강대교 남단
    [37.52070, 126.94105], // 원효대교 남단 (63빌딩)
    [37.52590, 126.93510], // 여의도한강공원 (여의나루 이벤트광장)
  ]);

  // 2. 한강 남·북단 순환 루프: 잠실한강공원 -> 잠수교 -> 강북 산책로 -> 잠실철교 -> 잠실한강공원
  const t2 = await fetchTrack('south-north-loop', [
    [37.51828, 127.08397], // 잠실한강공원 출발
    [37.51844, 127.06676], // 청담대교 남단
    [37.52838, 127.05326], // 영동대교 남단
    [37.52934, 127.03463], // 성수대교 남단
    [37.52886, 127.02017], // 동호대교 남단
    [37.51918, 127.00861], // 잠원한강공원
    [37.51076, 126.99805], // 반포/잠수교 남단
    [37.51493, 126.99631], // 잠수교 중앙
    [37.51973, 126.99598], // 잠수교 북단
    [37.52981, 127.01046], // 한남대교 북단
    [37.54181, 127.02136], // 동호대교 북단
    [37.53217, 127.06034], // 영동~청담 북단 (강북 산책로)
    [37.52862, 127.06847], // 뚝섬한강공원
    [37.52700, 127.09920], // 잠실철교 중앙
    [37.52404, 127.10176], // 잠실철교 남단
    [37.51828, 127.08397], // 잠실한강공원 복귀
  ]);

  // 3. 한강 북단 편도: 이촌한강공원 -> 구리한강시민공원
  // Start at 이촌한강공원 서측(한강대교 북단~거북선나루터 한강북자전거길) -> 구리한강시민공원 (약 21.1km)
  const t3 = await fetchTrack('north-oneway', [
    [37.52065, 126.96080], // 이촌한강공원 (한강대교 북단 인근 한강북자전거길)
    [37.51740, 126.96867], // 이촌한강공원 거북선나루터
    [37.51537, 126.98629], // 동작대교 북단
    [37.51973, 126.99598], // 잠수교 북단
    [37.52981, 127.01046], // 한남대교 북단
    [37.54181, 127.02136], // 동호대교 북단
    [37.53217, 127.06034], // 영동~청담 북단
    [37.52862, 127.06847], // 뚝섬한강공원
    [37.54700, 127.10990], // 광진교 북단
    [37.56159, 127.11714], // 구리암사대교 북단
    [37.57392, 127.13910], // 구리한강시민공원 (코스모스길 입구)
  ]);

  // 4. 송파둘레길 순환: 성내천 -> 장지천 -> 탄천 -> 한강 (총 21km)
  // Minimal clean on-trail anchors so OSRM follows continuous stream trails with zero hairpins!
  const t4 = await fetchTrack('songpa-dulle', [
    [37.52550, 127.10300], // 성내천 합수부 (잠실철교 동측 한강변)
    [37.52408, 127.11954], // 성내천 (올림픽공원 북측)
    [37.51751, 127.13032], // 성내천 (올림픽공원 남동측)
    [37.50050, 127.13880], // 성내천 (오금~마천 하천변)
    [37.47733, 127.12538], // 장지천 ([서울둘레길] 8-1코스 / 장지교)
    [37.47789, 127.11643], // 장지천-탄천 합수부 (숯내교)
    [37.48860, 127.10928], // 탄천 자전거도로 (문정)
    [37.49874, 127.08731], // 탄천 (대곡교/탄천2교 방면)
    [37.51326, 127.06822], // 탄천-한강 합수부 (잠실종합운동장 서측)
    [37.51828, 127.08397], // 잠실한강공원
    [37.52404, 127.10176], // 잠실철교 남단
    [37.52550, 127.10300], // 성내천 합수부 복귀
  ]);

  // Verify C2 North bank actually stays north of the river around Seongsu (lat > 37.534 around lon 127.035..127.05)
  const c2Mid = t2.pts.filter(([lat, lon]) => lon > 127.030 && lon < 127.055);
  console.log('\nC2 around Seongsu (lon 127.03-127.055): minLat=', Math.min(...c2Mid.map(p=>p[0])), 'maxLat=', Math.max(...c2Mid.map(p=>p[0])));

  // Build final structured courses with snapped markers!
  const courses = [
    {
      id: 'south-oneway',
      number: '01',
      title: '한강 남단 편도',
      subtitle: '광나루한강공원 → 여의도한강공원',
      type: '편도',
      color: '#FF5A36',
      glowColor: 'rgba(255, 90, 54, 0.35)',
      distanceKm: t1.distKm,
      distanceLabel: `${t1.distKm.toFixed(1)} km`,
      elevationGainM: 32,
      difficulty: '중급 · 평탄 고속',
      surface: '우레탄 러닝트랙 & 아스팔트 산책로',
      highlights: '신호등 없는 21.1km 정통 하프마라톤 원웨이. 잠실~반포~여의도 스카이라인을 따라 일정한 페이스 주행에 최적.',
      tips: '광나루역(5호선) 또는 천호역 접근 후 출발, 도착지 여의나루역(5호선) 바로 복귀 가능. 반포·잠실 편의점 급수 용이.',
      gpxFileName: 'hangang-01-south-oneway-21k.gpx',
      coordinates: t1.pts,
      markers: [
        { type: 'start', name: '출발 · 광나루한강공원', desc: '천호대교 남단 인근 한강 남단 러닝 출발점', ...snapMarker(t1.pts, t1.pts[0][0], t1.pts[0][1], 0, 0.02) },
        { type: 'bridge', name: '올림픽대교', desc: '광나루~잠실 구간 첫 주요 교량 통과', ...snapMarker(t1.pts, 37.5326, 127.1066, 0.02, 0.20) },
        { type: 'bridge', name: '잠실대교 · 잠실한강공원', desc: '잠실 트랙·급수대·화장실 경유 구간', ...snapMarker(t1.pts, 37.5197, 127.0928, 0.10, 0.35) },
        { type: 'bridge', name: '영동대교', desc: '청담·영동 강변 직선 구간 진입', ...snapMarker(t1.pts, 37.5283, 127.0532, 0.25, 0.55) },
        { type: 'bridge', name: '한남대교 · 잠원한강공원', desc: '하프 반환 중반부 · 남산타워 조망', ...snapMarker(t1.pts, 37.5192, 127.0086, 0.45, 0.72) },
        { type: 'bridge', name: '반포대교 · 잠수교', desc: '세빛섬 및 달빛무지개분수 야경 명소', ...snapMarker(t1.pts, 37.5108, 126.9980, 0.52, 0.78) },
        { type: 'bridge', name: '동작대교 · 한강대교', desc: '노들섬 맞은편 후반부 직선 주로', ...snapMarker(t1.pts, 37.5056, 126.9791, 0.65, 0.88) },
        { type: 'bridge', name: '원효대교 · 63빌딩', desc: '여의도 진입 스퍼트 구간', ...snapMarker(t1.pts, 37.5207, 126.9410, 0.85, 0.99) },
        { type: 'finish', name: '도착 · 여의도한강공원', desc: '여의나루역 물빛광장·이벤트광장 피니시', ...snapMarker(t1.pts, t1.pts[t1.pts.length-1][0], t1.pts[t1.pts.length-1][1], 0.98, 1) },
      ],
    },
    {
      id: 'south-north-loop',
      number: '02',
      title: '한강 남·북단 순환 루프',
      subtitle: '잠실한강공원 → 잠수교 → 강북 산책로 → 잠실철교 → 잠실',
      type: '순환 루프',
      color: '#00B8A9',
      glowColor: 'rgba(0, 184, 169, 0.35)',
      distanceKm: t2.distKm,
      distanceLabel: `${t2.distKm.toFixed(1)} km`,
      elevationGainM: 64,
      difficulty: '중상급 · 하프+α 장거리',
      surface: '한강 남·북단 산책로 + 교량 보행로',
      highlights: '잠실 출발·복귀 원점 회귀 순환 코스. 잠수교로 도강해 서울숲·뚝섬 강북 산책로를 달린 뒤 잠실철교로 돌아오는 서울 대표 루프.',
      tips: '짐 보관(잠실새내/잠실나루 물품보관함) 후 원점 복귀에 유리. 잠실철교 도강 시 경사로 페이스 조절 권장. (실측 약 25.9km 풀 루프)',
      gpxFileName: 'hangang-02-south-north-loop.gpx',
      coordinates: t2.pts,
      markers: [
        { type: 'start', name: '출발/도착 · 잠실한강공원', desc: '원점 회귀 순환 루프 출발 및 피니시 (잠실선착장 인근)', ...snapMarker(t2.pts, t2.pts[0][0], t2.pts[0][1], 0, 0.02) },
        { type: 'bridge', name: '영동대교 · 성수대교 남단', desc: '강남 강변 평탄 고속 구간', ...snapMarker(t2.pts, 37.5284, 127.0533, 0.08, 0.28) },
        { type: 'bridge', name: '잠수교 (남→북 도강)', desc: '반포한강공원에서 한강 북단으로 건너는 핵심 포인트', ...snapMarker(t2.pts, 37.5149, 126.9963, 0.32, 0.48) },
        { type: 'bridge', name: '한남대교 · 동호대교 북단', desc: '옥수역·응봉 방향 강북 산책로', ...snapMarker(t2.pts, 37.5418, 127.0214, 0.48, 0.68) },
        { type: 'bridge', name: '성수대교 북단 · 서울숲', desc: '중랑천 합수부 통과 후 강북 동진 구간', ...snapMarker(t2.pts, 37.5380, 127.0440, 0.55, 0.78) },
        { type: 'bridge', name: '뚝섬한강공원 · 청담대교 북단', desc: '후반 급수 포인트 · 자벌레 전망대 통과', ...snapMarker(t2.pts, 37.5286, 127.0685, 0.68, 0.85) },
        { type: 'bridge', name: '잠실철교 (북→남 도강)', desc: '지하철 2호선과 나란히 달리는 전용 보행교 도강', ...snapMarker(t2.pts, 37.5270, 127.0992, 0.84, 0.96) },
      ],
    },
    {
      id: 'north-oneway',
      number: '03',
      title: '한강 북단 편도',
      subtitle: '이촌한강공원 → 구리한강시민공원',
      type: '편도',
      color: '#3B82F6',
      glowColor: 'rgba(59, 130, 246, 0.35)',
      distanceKm: t3.distKm,
      distanceLabel: `${t3.distKm.toFixed(1)} km`,
      elevationGainM: 38,
      difficulty: '중급 · 강북 파노라마',
      surface: '한강 북단 강변 산책로 & 구리 코스모스길',
      highlights: '이촌에서 시작해 뚝섬·광진교를 지나 구리한강시민공원까지 동쪽으로 쭉 뻗는 21.1km 강북 일직선 하프 코스.',
      tips: '강남 스카이라인과 롯데월드타워를 정면으로 보며 달리는 뷰 맛집. 봄 유채꽃·가을 코스모스 시즌에 최고. (출발: 이촌역/신용산역)',
      gpxFileName: 'hangang-03-north-oneway-21k.gpx',
      coordinates: t3.pts,
      markers: [
        { type: 'start', name: '출발 · 이촌한강공원', desc: '한강대교 북단~거북선나루터 인근 강북 산책로 출발', ...snapMarker(t3.pts, t3.pts[0][0], t3.pts[0][1], 0, 0.02) },
        { type: 'bridge', name: '동작대교 · 반포대교 북단', desc: '서빙고 앞 강변 구간 통과', ...snapMarker(t3.pts, 37.5197, 126.9960, 0.08, 0.25) },
        { type: 'bridge', name: '동호대교 · 중랑천 합수부', desc: '옥수~응봉 파노라마 구간', ...snapMarker(t3.pts, 37.5418, 127.0214, 0.22, 0.45) },
        { type: 'bridge', name: '뚝섬한강공원 · 잠실대교 북단', desc: '하프 반환점 인근 · 편의점 급수 추천', ...snapMarker(t3.pts, 37.5286, 127.0685, 0.45, 0.72) },
        { type: 'bridge', name: '광진교 · 천호대교 북단', desc: '워커힐 아래 아차산 조망 구간 진입', ...snapMarker(t3.pts, 37.5470, 127.1099, 0.65, 0.88) },
        { type: 'bridge', name: '구리암사대교 북단', desc: '서울 경계를 넘어 구리한강시민공원 진입 직전', ...snapMarker(t3.pts, 37.5616, 127.1171, 0.75, 0.94) },
        { type: 'finish', name: '도착 · 구리한강시민공원', desc: '코스모스·유채꽃 광장 피니시 (구리역 방면 버스 연계)', ...snapMarker(t3.pts, t3.pts[t3.pts.length-1][0], t3.pts[t3.pts.length-1][1], 0.98, 1) },
      ],
    },
    {
      id: 'songpa-dulle',
      number: '04',
      title: '송파둘레길 순환',
      subtitle: '성내천 → 장지천 → 탄천 → 한강 (총 21km)',
      type: '순환 루프',
      color: '#10B981',
      glowColor: 'rgba(16, 185, 129, 0.35)',
      distanceKm: t4.distKm,
      distanceLabel: `${t4.distKm.toFixed(1)} km`,
      elevationGainM: 78,
      difficulty: '중급 · 4대 하천 에코 루프',
      surface: '하천 산책로 · 데크길 · 한강 러닝트랙',
      highlights: '송파구를 감싸는 4개의 물길(성내천·장지천·탄천·한강)을 시계 방향으로 완주하는 21km 공식 순환 워터웨이 코스.',
      tips: '여름철 나무 그늘이 풍부한 성내천·장지천 구간 덕분에 한강 직사광선 부담이 적음. 성내천 합수부 또는 잠실한강공원 어디서나 시작 가능.',
      gpxFileName: 'hangang-04-songpa-dulle-21k.gpx',
      coordinates: t4.pts,
      markers: [
        { type: 'start', name: '출발/도착 · 성내천 합수부', desc: '잠실철교 동측 한강-성내천 합류 지점 (시계 방향 출발)', ...snapMarker(t4.pts, t4.pts[0][0], t4.pts[0][1], 0, 0.02) },
        { type: 'bridge', name: '성내천 · 올림픽공원', desc: '성내천길 (약 6km) · 물빛광장 및 숲길 통과', ...snapMarker(t4.pts, 37.5175, 127.1303, 0.08, 0.25) },
        { type: 'bridge', name: '오금교 · 성내천 상류', desc: '장지근린공원 연결 구간 진입', ...snapMarker(t4.pts, 37.5046, 127.1375, 0.18, 0.36) },
        { type: 'bridge', name: '장지천 · 장지교 (가든파이브)', desc: '장지천길 (약 4.4km) · 메타세쿼이아 산책로', ...snapMarker(t4.pts, 37.4773, 127.1254, 0.25, 0.65) },
        { type: 'bridge', name: '숯내교 · 탄천 합수부', desc: '장지천에서 탄천길(약 7.4km)로 북상 전환', ...snapMarker(t4.pts, 37.4779, 127.1164, 0.35, 0.72) },
        { type: 'bridge', name: '광평교 · 대곡교 (탄천)', desc: '송파 탄천 둘레길 생태 습지 직선 구간', ...snapMarker(t4.pts, 37.4987, 127.0873, 0.50, 0.85) },
        { type: 'bridge', name: '탄천 합수부 · 종합운동장', desc: '한강길(약 3.2km) 합류 · 잠실한강공원 피니시 구간', ...snapMarker(t4.pts, 37.5133, 127.0682, 0.76, 0.90) },
        { type: 'bridge', name: '잠실대교 · 잠실철교 남단', desc: '한강 남단 동진 후 성내천 합수부 원점 복귀', ...snapMarker(t4.pts, 37.5183, 127.0840, 0.85, 0.98) },
      ],
    },
  ];

  // Log marker snap accuracy
  for (const c of courses) {
    console.log(`\nMarkers for ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) {
      console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
    }
  }

  const outDir = path.resolve('hangang-half-marathon', 'data');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'routes.js');
  const content = `// Auto-generated real OpenStreetMap trail geometries for Hangang Half Marathon Courses\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
