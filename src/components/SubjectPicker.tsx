import { useEffect, useRef, useState } from 'react';
import { cutPhoto, GUESSES, readPhoto, type TapPoint } from '../lib/cutout';

interface SubjectPickerProps {
  file: File;
  /** 第幾張，從 1 開始 */
  number: number;
  taps: TapPoint[];
  onChange: (taps: TapPoint[]) => void;
}

const STATUS = {
  finding: '正在找主角…',
  found: '亮的地方是主角',
  missing: '沒找到主角，點一下告訴我',
  failed: '去背工具沒下載成功，等網路好一點再點一次',
};

/** 一張照片，點哪裡就把那裡當主角；沒選到的地方會變淡 */
export function SubjectPicker({ file, number, taps, onChange }: SubjectPickerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<keyof typeof STATUS>('finding');

  useEffect(() => {
    let isStale = false;
    const draw = (image: HTMLCanvasElement, fade: number) => {
      const canvas = canvasRef.current;
      const c = canvas?.getContext('2d');
      if (isStale || !canvas || !c) return null;
      const k = Math.min(1, 640 / image.height);
      canvas.width = image.width * k;
      canvas.height = image.height * k;
      c.drawImage(image, 0, 0, canvas.width, canvas.height);
      c.fillStyle = `rgba(255,255,255,${fade})`;
      c.fillRect(0, 0, canvas.width, canvas.height);
      return { c, k };
    };
    setStatus('finding');
    readPhoto(file)
      .then((image) => {
        draw(image, 0);
        return cutPhoto(file, taps);
      })
      .then(({ image, subject }) => {
        if (isStale) return;
        const on = draw(image, subject ? 0.72 : 0);
        if (on && subject) {
          const { c, k } = on;
          c.drawImage(subject.canvas, subject.x * k, subject.y * k, subject.canvas.width * k, subject.canvas.height * k);
        }
        setStatus(subject ? 'found' : 'missing');
      })
      .catch(() => {
        if (!isStale) setStatus('failed');
      });
    return () => {
      isStale = true;
    };
  }, [file, taps]);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    // 鍵盤按下去沒有座標，改成輪流試幾個常見的位置
    if (e.detail === 0) {
      const tried = GUESSES.findIndex((g) => g.x === taps[0]?.x && g.y === taps[0]?.y);
      onChange([GUESSES[(tried + 1) % GUESSES.length]]);
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    onChange([...taps, { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height }]);
  };

  return (
    <div className="shrink-0 snap-start md:max-w-full">
      <button
        type="button"
        onClick={handleClick}
        aria-label={`第 ${number} 張照片，點一下主角`}
        className="block cursor-crosshair focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
      >
        <canvas ref={canvasRef} className="block h-36 w-auto bg-[var(--bg-muted)] md:h-auto md:max-h-64 md:max-w-full" />
      </button>
      <div className="flex min-h-[44px] items-center gap-3 text-xs text-[var(--text-secondary)]">
        <span role="status">{STATUS[status]}</span>
        {taps.length > 0 && (
          <button
            type="button"
            aria-label={`第 ${number} 張照片重選主角`}
            onClick={() => onChange([])}
            className="tactile-btn min-h-[44px] px-1 font-semibold text-[var(--text-primary)] underline underline-offset-4"
          >
            重選
          </button>
        )}
      </div>
    </div>
  );
}
