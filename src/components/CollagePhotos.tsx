import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import { readShot } from '../lib/photoCheck';
import { stopChoices } from '../lib/tripPoster';
import { monthDay } from '../lib/tripPosterData';

interface CollagePhotosProps {
  plan: TripPlanResult;
  files: File[];
  /** 每張照片放整趟的第幾站，-1 是只放封面 */
  places: number[];
  /** 拍攝時間，例如 2027-01-13T10:20；沒有的要請使用者自己確認 */
  times: (string | undefined)[];
  onPlace: (index: number, place: number) => void;
  onRemove: (index: number) => void;
}

/** 每張照片一列：縮圖、放哪一站、拿掉 */
export function CollagePhotos({ plan, files, places, times, onPlace, onRemove }: CollagePhotosProps) {
  const choices = useMemo(() => stopChoices(plan), [plan]);
  const days = useMemo(() => [...new Set(choices.map((c) => c.day))], [choices]);
  return (
    <ul className="mt-2 flex snap-x gap-5 overflow-x-auto md:block">
      {files.map((file, i) => (
        <li key={`${file.name}-${file.lastModified}-${file.size}-${i}`} className="flex w-72 shrink-0 snap-start items-center gap-3 border-[var(--border-subtle)] py-2 md:w-auto md:border-t">
          <Thumb file={file} number={i + 1} />
          <label className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">
            第 {i + 1} 張放在
            <select
              value={places[i]}
              onChange={(e) => onPlace(i, Number(e.target.value))}
              className="block min-h-[44px] w-full border-b border-[var(--text-primary)] bg-transparent text-base text-[var(--text-primary)]"
            >
              <option value={-1}>只放封面</option>
              {days.map((day) => (
                <optgroup key={day} label={day}>
                  {choices.map((c, k) => c.day === day && <option key={k} value={k}>{c.name}</option>)}
                </optgroup>
              ))}
            </select>
            <span className="tabular-nums mt-1 block">
              {times[i] ? `${monthDay(times[i].slice(0, 10))} ${times[i].slice(11)} 拍` : '沒有拍攝時間，看一下放對站了嗎'}
            </span>
          </label>
          <button
            type="button"
            aria-label={`拿掉第 ${i + 1} 張`}
            onClick={() => onRemove(i)}
            className="tactile-btn -mr-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--text-primary)]"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Thumb({ file, number }: { file: File; number: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isBroken, setIsBroken] = useState(false);
  useEffect(() => {
    let isStale = false;
    setIsBroken(false);
    readShot(file).then(
      ({ image }) => {
        const canvas = canvasRef.current;
        const c = canvas?.getContext('2d');
        if (isStale || !canvas || !c) return;
        const k = Math.max(canvas.width / image.width, canvas.height / image.height);
        const [w, h] = [image.width * k, image.height * k];
        c.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      },
      () => {
        if (!isStale) setIsBroken(true);
      },
    );
    return () => {
      isStale = true;
    };
  }, [file]);
  if (isBroken) {
    return (
      <p role="alert" className="w-16 shrink-0 text-xs leading-snug text-[var(--status-red-text)]">
        檔案不完整或讀不出來，沒放進去
      </p>
    );
  }
  return <canvas ref={canvasRef} width={128} height={128} role="img" aria-label={`第 ${number} 張照片`} className="h-16 w-16 shrink-0 bg-[var(--bg-muted)]" />;
}
