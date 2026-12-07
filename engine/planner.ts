import type {
  CuratedSpot,
  DayPlan,
  DayStop,
  SeaRiskLevel,
  TransportLeg,
  TripInput,
} from '../schema/trip';
import ferryFallbackData from '../data/static/ferry-fallback.json';
import { addDaysYmd, formatMinutesAsHm } from './dateUtils';
import { generateGoogleMapsRouteUrl, generateGoogleMapsUrl } from './exporters';
import { type HolidayItem, resolveTransitHubs } from './pricing';

const DESTINATION_GATEWAY: Record<string, string> = {
  penghu: '澎湖馬公機場／馬公港',
  xiaoliuqiu: '小琉球白沙尾／大福漁港',
  taipei: '台北車站旅宿圈',
  tainan: '台南車站／中西區',
  hualien_taitung: '花蓮／台東車站',
  kinmen: '金門尚義機場',
  matsu: '馬祖南竿機場／福澳港',
  green_island: '綠島南寮漁港',
  orchid_island: '蘭嶼開元港',
  other_tw: '目的地主要轉運站',
};

export function buildDayPlans(
  input: TripInput,
  availableSpots: CuratedSpot[],
  seaForecast?: { level: SeaRiskLevel; waveHeightM?: number; warning?: string },
  holidays: HolidayItem[] = []
): DayPlan[] {
  const { startDate, days, group, origin, destination, preferredTransport, pace, avoidRainOutdoor } =
    input;
  const isFamilyFriendly = group.senior65Plus > 0 || group.infantUnder3 > 0;
  const maxStopsPerDay = isFamilyFriendly ? 3 : pace === 'packed' ? 5 : pace === 'relaxed' ? 3 : 4;

  const transitHub = resolveTransitHubs(origin, destination);
  const holidaySet = new Set(holidays.filter((h) => h.isHoliday).map((h) => h.date));
  const ferryRoute = ferryFallbackData.find((r) => r.region === destination);

  // 同區域景點池（優先篩選無障礙與友善步調）
  const regionSpots = availableSpots.filter((s) => s.region === destination);
  const sortedPool = [...regionSpots].sort((a, b) => {
    if (isFamilyFriendly) {
      if (a.wheelchairAndStrollerFriendly !== b.wheelchairAndStrollerFriendly) {
        return a.wheelchairAndStrollerFriendly ? -1 : 1;
      }
    }
    if (avoidRainOutdoor && seaForecast && seaForecast.level !== 'green') {
      if (a.isIndoor !== b.isIndoor) {
        return a.isIndoor ? -1 : 1;
      }
    }
    return 0;
  });

  const usedSpotIds = new Set<string>();
  const dayPlans: DayPlan[] = [];

  for (let dayIdx = 1; dayIdx <= days; dayIdx++) {
    const { date: dateStr, weekday } = addDaysYmd(startDate, dayIdx - 1);
    const isHolidayOrWeekend = weekday === 0 || weekday === 6 || holidaySet.has(dateStr);

    const legs: TransportLeg[] = [];
    const isFirstDay = dayIdx === 1;
    const isLastDay = dayIdx === days;

    // 1. 去程交通段（第 1 天）
    if (isFirstDay) {
      if (destination === 'penghu' || destination === 'kinmen' || destination === 'matsu') {
        const useFerry = preferredTransport.includes('ferry') && !preferredTransport.includes('domestic_air');
        if (useFerry && ferryRoute) {
          legs.push({
            mode: 'ferry',
            from: ferryRoute.departureHarbor,
            to: ferryRoute.arrivalHarbor,
            departureTime: '09:00',
            arrivalTime: formatMinutesAsHm(9 * 60 + ferryRoute.estimatedMinutes),
            estimatedMinutes: ferryRoute.estimatedMinutes + 45, // 含港口報到 45 分緩衝
            source: 'ferry_fallback',
            sourceUrl: ferryRoute.sourceUrl,
            groupTotalFareTwd: 0,
            discountNotes: ['含港口提早報到 45 分鐘緩衝', '建議出發前點選官網確認開停航'],
            seaRisk: seaForecast,
          });
        } else {
          legs.push({
            mode: 'domestic_air',
            from: transitHub.airport,
            to: DESTINATION_GATEWAY[destination],
            departureTime: '08:30',
            arrivalTime: '09:30',
            estimatedMinutes: 60 + 45, // 含機場報到 45 分緩衝
            source: 'tdx_static',
            groupTotalFareTwd: 0,
            discountNotes: ['含國內線機場報到 45 分鐘門到門緩衝'],
          });
        }
      } else if (destination === 'xiaoliuqiu' || destination === 'green_island' || destination === 'orchid_island') {
        if (
          (destination === 'xiaoliuqiu' && origin !== 'kaohsiung' && origin !== 'pingtung') ||
          ((destination === 'green_island' || destination === 'orchid_island') && origin !== 'yilan_hualien_taitung')
        ) {
          const useHsr = preferredTransport.includes('hsr') && destination === 'xiaoliuqiu';
          legs.push({
            mode: useHsr ? 'hsr' : 'tra',
            from: useHsr ? transitHub.hsrStation : transitHub.traStation,
            to: destination === 'xiaoliuqiu' ? '高鐵左營／高雄轉運站' : '台鐵台東車站',
            departureTime: '07:15',
            arrivalTime: '09:00',
            estimatedMinutes: 105 + 20, // 雙鐵 20 分鐘緩衝
            source: 'tdx_static',
            groupTotalFareTwd: 0,
            discountNotes: ['含雙鐵車站進站與轉乘 20 分鐘緩衝'],
          });
        }
        if (ferryRoute) {
          legs.push({
            mode: 'ferry',
            from: ferryRoute.departureHarbor,
            to: ferryRoute.arrivalHarbor,
            departureTime: '10:30',
            arrivalTime: formatMinutesAsHm(10 * 60 + 30 + ferryRoute.estimatedMinutes),
            estimatedMinutes: ferryRoute.estimatedMinutes + 45,
            source: 'ferry_fallback',
            sourceUrl: ferryRoute.sourceUrl,
            groupTotalFareTwd: 0,
            discountNotes: ['含碼頭報到 45 分鐘緩衝', '小離島民營船班雙層備援'],
            seaRisk: seaForecast,
          });
        }
      } else {
        // 本島線（台南 / 花東 / 台北）
        const useHsr = preferredTransport.includes('hsr') && destination !== 'hualien_taitung';
        const sameCity =
          (origin === 'taipei_keelung' && destination === 'taipei') ||
          (origin === 'tainan' && destination === 'tainan') ||
          (origin === 'yilan_hualien_taitung' && destination === 'hualien_taitung');

        if (!sameCity) {
          legs.push({
            mode: useHsr ? 'hsr' : 'tra',
            from: useHsr ? transitHub.hsrStation : transitHub.traStation,
            to: DESTINATION_GATEWAY[destination] ?? '目的地車站',
            departureTime: '08:20',
            arrivalTime: '09:40',
            estimatedMinutes: 80 + 20, // 雙鐵 +20 分緩衝
            source: 'tdx_static',
            groupTotalFareTwd: 0,
            discountNotes: ['含車站動線與取票 20 分鐘門到門緩衝'],
          });
        }
      }
    }

    // 2. 島內／市區當地交通（長輩幼兒時自動避開機車）
    const localMode =
      preferredTransport.includes('rental_car') || (isFamilyFriendly && preferredTransport.includes('scooter'))
        ? 'rental_car'
        : preferredTransport.includes('scooter')
        ? 'scooter'
        : preferredTransport.includes('taiwan_tourist_shuttle')
        ? 'taiwan_tourist_shuttle'
        : 'youbike';

    legs.push({
      mode: localMode,
      from: DESTINATION_GATEWAY[destination] ?? '市區住宿',
      to: '當日巡禮景點動線',
      estimatedMinutes: 30,
      source: 'distance_estimate',
      groupTotalFareTwd: 0,
      discountNotes: isFamilyFriendly && preferredTransport.includes('scooter')
        ? ['有長輩或幼兒同行，已自動改為包車／租車或台灣好行友善步調']
        : [],
    });

    // 3. 挑選當日景點（避開公休日、盡量不重複）
    const openCandidates = sortedPool.filter(
      (s) => s.category !== 'lodging' && !s.closedDays.includes(weekday)
    );
    const indoorBackups = openCandidates.filter((s) => s.isIndoor);

    const dayLimit = isLastDay ? Math.min(maxStopsPerDay, 2) : maxStopsPerDay;
    const stops: DayStop[] = [];
    let cursorMinutes = isFirstDay ? 11 * 60 + 15 : 9 * 60 + 30;
    const maxFinishMinutes = isLastDay ? 15 * 60 + 30 : 20 * 60; // 離島／最後一天保留回程緩衝

    const pickNextSpot = (): CuratedSpot | undefined => {
      const fresh = openCandidates.find((s) => !usedSpotIds.has(s.id) && s.category !== 'indoor_backup');
      if (fresh) return fresh;
      const freshAny = openCandidates.find((s) => !usedSpotIds.has(s.id));
      if (freshAny) return freshAny;
      if (openCandidates.length > 0) return openCandidates[stops.length % openCandidates.length];
      return sortedPool[stops.length % Math.max(1, sortedPool.length)];
    };

    for (let s = 0; s < dayLimit; s++) {
      const spot = pickNextSpot();
      if (!spot) break;
      if (cursorMinutes + spot.stayMinutes > maxFinishMinutes && stops.length >= 1) {
        break;
      }

      usedSpotIds.add(spot.id);
      const backup = indoorBackups.find((b) => b.id !== spot.id);
      const shouldAutoRainBackup =
        Boolean(avoidRainOutdoor) &&
        Boolean(seaForecast && seaForecast.level !== 'green') &&
        !spot.isIndoor &&
        Boolean(backup);

      const finalSpot = shouldAutoRainBackup && backup ? backup : spot;
      const startTime = formatMinutesAsHm(cursorMinutes);
      const endTime = formatMinutesAsHm(cursorMinutes + finalSpot.stayMinutes);
      cursorMinutes += finalSpot.stayMinutes + 30; // 含門到門移動 30 分鐘

      stops.push({
        stopId: `stop-d${dayIdx}-${s + 1}`,
        spot: finalSpot,
        startTime,
        endTime,
        isUsingBackup: shouldAutoRainBackup,
        backupSpot: shouldAutoRainBackup ? spot : backup,
        googleMapsUrl: generateGoogleMapsUrl(finalSpot.lat, finalSpot.lng),
      });
    }

    // 4. 最後一天回程交通（保留 45 分鐘離島／20 分鐘雙鐵報到緩衝）
    if (isLastDay && days > 1) {
      const isIsland = ['penghu', 'xiaoliuqiu', 'kinmen', 'matsu', 'green_island', 'orchid_island'].includes(
        destination
      );
      if (isIsland) {
        legs.push({
          mode: ferryRoute && (destination === 'xiaoliuqiu' || preferredTransport.includes('ferry')) ? 'ferry' : 'domestic_air',
          from: DESTINATION_GATEWAY[destination],
          to: ferryRoute && destination === 'xiaoliuqiu' ? ferryRoute.departureHarbor : transitHub.airport,
          departureTime: '16:45',
          arrivalTime: '17:45',
          estimatedMinutes: 60 + 45,
          source: ferryRoute ? 'ferry_fallback' : 'tdx_static',
          sourceUrl: ferryRoute?.sourceUrl,
          groupTotalFareTwd: 0,
          discountNotes: ['已預留 45 分鐘離島回程港口／機場報到緩衝'],
          seaRisk: seaForecast,
        });
      }
    }

    const googleMapsRouteUrl = generateGoogleMapsRouteUrl(
      stops.map((s) => ({ lat: s.spot.lat, lng: s.spot.lng }))
    );

    dayPlans.push({
      dayIndex: dayIdx,
      date: dateStr,
      weekday,
      isHolidayOrWeekend,
      seaRisk: seaForecast,
      legs,
      stops,
      googleMapsRouteUrl,
    });
  }

  return dayPlans;
}
