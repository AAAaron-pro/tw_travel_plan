import { describe, expect, it } from 'vitest';
import { compactHsr, mergeTraWeek, traTrainType } from './build-rail-timetable';

const tra = (Train: string, dep: string) => ({
  Train,
  CarClass: '1107',
  TimeInfos: [
    { Station: '1000', ARRTime: dep, DEPTime: dep },
    { Station: '1001', ARRTime: '08:10:00', DEPTime: '08:11:00' },
    { Station: '7000', ARRTime: '10:00:30', DEPTime: '10:02:00' },
  ],
});

describe('時刻表精簡', () => {
  it('同車次同時刻併成一筆，時刻不同的分開', () => {
    const trains = mergeTraWeek([
      { weekday: 0, trains: [tra('402', '08:00:00')] },
      { weekday: 1, trains: [tra('402', '08:00:00')] },
      { weekday: 6, trains: [tra('402', '08:05:00')] },
    ]);
    expect(trains.map((t) => [t[1], t[2], t[3].length])).toEqual([
      ['普悠瑪', '1100000', 2],
      ['普悠瑪', '0000001', 2],
    ]);
  });

  it('不認得的車種不亂標', () => {
    expect(traTrainType('110G')).toBe('自強');
    expect(traTrainType('1150')).toBe('台鐵');
  });

  it('高鐵起站沒有到站時間也讀得到', () => {
    const [train] = compactHsr([
      {
        GeneralTimetable: {
          GeneralTrainInfo: { TrainNo: '0001' },
          ServiceDay: { Sunday: 1, Monday: 0 },
          StopTimes: [
            { StationName: { Zh_tw: '台北' }, DepartureTime: '08:00' },
            { StationName: { Zh_tw: '台中' }, ArrivalTime: '08:50' },
          ],
        },
      },
    ]);
    expect(train).toEqual(['0001', '高鐵', '1000000', [[1, '08:00', '08:00'], [6, '08:50', '08:50']]]);
  });
});
