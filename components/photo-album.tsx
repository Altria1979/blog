"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { AlbumPhoto } from "../lib/article-images";
import { Icon } from "./icon";
import "./photo-album.css";

type AlbumProps = {
  photos: AlbumPhoto[];
  heading?: string;
  audio?: string;
};

const digits = (n: number) => String(n).padStart(2, "0");
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${digits(Math.floor(seconds % 60))}`;

function arrange(photos: AlbumPhoto[]) {
  const pages: (AlbumPhoto & { index: number })[][] = [];
  const months = new Map<string, number>();
  photos.forEach((photo, index) => {
    const month = photo.date?.slice(0, 7);
    const previous = photos[index - 1];
    if (!previous || photo.page === undefined || previous.page !== photo.page ||
      previous.date?.slice(0, 7) !== month || pages[pages.length - 1].length === 3) pages.push([]);
    if (month && !months.has(month)) months.set(month, pages.length - 1);
    pages[pages.length - 1].push({ ...photo, index });
  });
  return { pages, months: Array.from(months) };
}

export function PhotoAlbum({ photos, heading = "影像日记", audio }: AlbumProps) {
  const leadingNumber = heading.match(/^\d+/)?.[0];
  const { pages, months } = useMemo(() => arrange(photos), [photos]);
  const root = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const music = useRef<HTMLAudioElement>(null);
  const startX = useRef<number | null>(null);
  const dragged = useRef(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [soundError, setSoundError] = useState(false);
  const [duration, setDuration] = useState(pages.length * 3);
  const [time, setTime] = useState(0);
  const step = duration / pages.length;
  const page = Math.min(pages.length - 1, Math.floor(time / step));
  const spread = pages[page];
  const first = spread[0], last = spread[spread.length - 1];
  const layout = spread.map(photo => photo.wide ? "w" : "p").join("");
  const withMusic = audio && !soundError;

  function seek(seconds: number) {
    const next = Math.max(0, Math.min(duration, seconds));
    setTime(next);
    if (music.current && withMusic) music.current.currentTime = next;
  }

  function go(index: number) {
    if (index >= 0 && index < pages.length) seek(index * step + (index ? 0.001 : 0));
  }

  function pause() {
    music.current?.pause();
    setPlaying(false);
  }

  function toggle() {
    if (playing) return pause();
    if (time >= duration) seek(0);
    if (!withMusic || !music.current) return setPlaying(true);
    music.current.play().catch(error => {
      if (error.name !== "AbortError") setSoundError(true);
    });
  }

  function showPhoto(index: number) {
    if (index < 0 || index >= photos.length) return;
    pause();
    if (!spread.some(photo => photo.index === index)) go(pages.findIndex(group => group.some(photo => photo.index === index)));
    setZoom(index);
    if (!dialog.current?.open) dialog.current?.showModal();
  }

  function move(delta: number) {
    if (zoom === null) go(page + delta);
    else showPhoto(zoom + delta);
  }

  const swipe = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      dragged.current = false;
      startX.current = event.clientX;
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
    },
    onPointerCancel() { startX.current = null; },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      if (startX.current === null) return;
      const delta = startX.current - event.clientX;
      startX.current = null;
      if (Math.abs(delta) > 32) {
        dragged.current = true;
        move(Math.sign(delta));
      }
    },
  };

  useEffect(() => {
    // Keep at most one extra spread ready, even for very long diaries.
    for (const photo of pages[page + 1] ?? []) {
      const image = new Image();
      image.src = photo.src;
    }
  }, [page, pages]);

  useEffect(() => {
    if (!playing || withMusic) return;
    const timer = window.setTimeout(() => {
      setTime((page + 1) * step + (page + 1 === pages.length ? 0 : 0.001));
      if (page + 1 === pages.length) setPlaying(false);
    }, ((page + 1) * step - time) * 1000);
    return () => window.clearTimeout(timer);
  }, [playing, withMusic, page, pages.length, step, time]);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) pause();
    });
    function pauseWhenHidden() {
      if (document.hidden) pause();
    }
    observer.observe(root.current!);
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", pauseWhenHidden);
    };
  }, []);

  return (
    <div ref={root} className="photo-album" role="region" aria-label={heading} tabIndex={0}
      onKeyDown={event => {
        if (event.target instanceof HTMLInputElement) return;
        if (event.key === "ArrowLeft") move(-1);
        else if (event.key === "ArrowRight") move(1);
        else if (zoom !== null) return;
        else if (event.key === "Home") go(0);
        else if (event.key === "End") go(pages.length - 1);
        else if (event.key === " " && event.target === event.currentTarget) toggle();
        else return;
        event.preventDefault();
      }}>
      <div className="album-heading" role="heading" aria-level={3}>
        {leadingNumber && <span>{leadingNumber}</span>}{heading.slice(leadingNumber?.length)}
      </div>
      {months.length > 1 && <div className="album-months" role="group" aria-label="按月份翻看">
        {months.map(([month, target]) => (
          <button type="button" key={month} data-month={Number(month.slice(5))} aria-label={month.replace("-", " 年 ") + " 月"}
            aria-current={first.date?.startsWith(month) ? "date" : undefined} onClick={() => go(target)}>{month.slice(5)}</button>
        ))}
      </div>}
      <div className="album-spread" data-layout={layout} key={page} {...swipe}>
        {spread.map(({ src, alt, index, wide }) => (
          <button type="button" data-photo-index={index + 1} key={index} aria-label={`放大第 ${index + 1} 张，${alt}`}
            className={wide || spread.length === 1 ? "album-fit" : undefined}
            onClick={e => { if (!e.detail || !dragged.current) showPhoto(index); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {(wide || spread.length === 1) && <img alt="" className="album-matte" src={src} draggable={false} />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={alt} draggable={false} />
          </button>
        ))}
      </div>
      <div className="album-note" aria-live={playing ? "off" : "polite"}>
        <span>{first.date?.slice(5).replace("-", ".")}{last.date !== first.date && ` — ${last.date?.slice(5).replace("-", ".")}`}</span>
        <span>{first.index + 1}{last !== first && ` – ${last.index + 1}`} / {photos.length}</span>
      </div>
      {audio && <audio ref={music} src={audio} preload="metadata" muted={muted}
        onLoadedMetadata={e => {
          const player = e.currentTarget;
          if (Number.isFinite(player.duration) && player.duration > 0) {
            const next = time / duration * player.duration;
            setDuration(player.duration);
            if (next) player.currentTime = next;
            setTime(next);
          }
        }}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setTime(duration); }}
        onError={() => setSoundError(true)} />}
      <input type="range" aria-label="播放进度" aria-valuetext={`${clock(time)} / ${clock(duration)}，第 ${page + 1} 页`}
        min={0} max={duration} step="any" value={time} onChange={e => seek(e.target.valueAsNumber)}
        style={{ backgroundSize: `${100 * time / duration}% 2px, 100% 2px` }} />
      <div className="album-controls">
        <button type="button" aria-label="上一页" disabled={page === 0} onClick={() => go(page - 1)}><Icon name="chevron" style={{ transform: "rotate(180deg)" }} /></button>
        <button className="album-play" type="button" aria-label={playing ? "暂停轮播" : "播放轮播"} onClick={toggle}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={playing ? "M5 4h5v16H5zm9 0h5v16h-5z" : "M6 3v18l15-9z"} />
          </svg>
        </button>
        <button type="button" aria-label="下一页" disabled={page === pages.length - 1} onClick={() => go(page + 1)}><Icon name="chevron" /></button>
        <span className="album-clock">{clock(time)} <span>/</span> {clock(duration)}</span>
        {withMusic && <button type="button" aria-label={muted ? "打开声音" : "静音"} onClick={() => setMuted(!muted)}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 9h4l6-5v16l-6-5H3Z" /><path d={muted ? "m17 9 5 6m0-6-5 6" : "M17 9q3 3 0 6M20 6q5 6 0 12"} />
          </svg>
        </button>}
      </div>
      <dialog ref={dialog} className="album-lightbox" aria-label="查看完整照片" onClose={() => setZoom(null)}
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        {zoom !== null && <>
          <button type="button" className="album-close" aria-label="关闭" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photos[zoom].src} alt={photos[zoom].alt} draggable={false} {...swipe} />
          <div>
            <button type="button" aria-label="上一张" disabled={!zoom} onClick={() => showPhoto(zoom - 1)}><Icon name="chevron" style={{ transform: "rotate(180deg)" }} /></button>
            <span>{photos[zoom].date}　{zoom + 1} / {photos.length}</span>
            <button type="button" aria-label="下一张" disabled={zoom === photos.length - 1} onClick={() => showPhoto(zoom + 1)}><Icon name="chevron" /></button>
          </div>
        </>}
      </dialog>
    </div>
  );
}
