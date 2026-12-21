import { useState, useEffect, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  ArrowRight,
} from 'lucide-react';
import { Swiper, SwiperSlide } from 'swiper/react';
import type { Swiper as Instance } from 'swiper';
import { EffectCreative } from 'swiper/modules';
import type { Promotion } from '@himalayan/validation';
import 'swiper/css';
import 'swiper/css/effect-creative';
import './hero-promotions.css';
type Slide = Omit<Promotion, 'active'> & { price?: string };
const creative = {
  prev: {
    translate: ['-100%', 0, -240] as [string, number, number],
    rotate: [0, 32, 0] as [number, number, number],
    origin: '100% 50%',
    shadow: true,
    opacity: 0,
  },
  next: {
    translate: ['100%', 0, -240] as [string, number, number],
    rotate: [0, -32, 0] as [number, number, number],
    origin: '0% 50%',
    shadow: true,
    opacity: 0,
  },
};
function category(href: string) {
  if (href.startsWith('/routes/')) return 'Popular routes';
  if (href.startsWith('/package')) return 'Tour packages';
  if (href === '/photography' || href === '/travel-films')
    return 'Photography & film';
  return 'Travel services';
}
export function HeroPromotions({ children }: { children: ReactNode }) {
  const [slides, setSlides] = useState<Slide[]>([]),
    [index, setIndex] = useState(0),
    [swiper, connect] = useState<Instance>(),
    [paused, pause] = useState(false),
    [reduced, reduce] = useState(false),
    [hidden, hide] = useState(false),
    [drag, hold] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => {
      reduce(motion.matches);
      pause(motion.matches);
    };
    const visibility = () => hide(document.hidden);
    change();
    visibility();
    motion.addEventListener('change', change);
    document.addEventListener('visibilitychange', visibility);
    void fetch('/api/v1/promotions', { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) return;
        const data = await r.json();
        if (Array.isArray(data.slides)) setSlides(data.slides);
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      motion.removeEventListener('change', change);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  const count = slides.length + 1;
  useEffect(() => {
    if (swiper && !swiper.destroyed) swiper.params.speed = reduced ? 0 : 760;
  }, [swiper, reduced]);
  useEffect(() => {
    if (!swiper || swiper.destroyed || count < 2 || paused || hidden || drag)
      return;
    const timer = setTimeout(() => swiper.slideNext(), 5000);
    return () => clearTimeout(timer);
  }, [count, index, paused, hidden, drag, swiper]);
  const Icon = paused ? Play : Pause;
  return (
    <div
      className={'journey' + (count > 1 ? ' rotating' : '')}
      onFocus={(e) => {
        if (
          e.target.matches(':focus-visible') &&
          !e.target.closest('.journey-nav')
        )
          pause(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          pause(true);
          if (e.key === 'ArrowLeft') swiper?.slidePrev();
          else swiper?.slideNext();
        }
      }}
    >
      <Swiper
        modules={[EffectCreative]}
        effect="creative"
        creativeEffect={creative}
        rewind
        speed={reduced ? 0 : 760}
        onSwiper={connect}
        onSlideChange={(s) => setIndex(s.activeIndex)}
        onTouchStart={() => hold(true)}
        onTouchEnd={() => hold(false)}
        grabCursor
      >
        <SwiperSlide>
          <div inert={index !== 0} className="intro-frame">
            {children}
          </div>
        </SwiperSlide>
        {slides.map((s, i) => (
          <SwiperSlide key={s.href + i}>
            <a
              href={s.href}
              className="trip-frame"
              inert={index !== i + 1}
              aria-label={s.title + ' — ' + s.cta}
            >
              <img
                alt=""
                src={s.image}
                loading={
                  i < 1 || Math.abs(index - i - 1) <= 1 ? 'eager' : 'lazy'
                }
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
              <div className="wrap">
                <div className="frame-copy">
                  <p className="eyebrow">{category(s.href)}</p>
                  <h2>{s.title}</h2>
                  <p className="hero-description">{s.description}</p>
                  <div className="frame-actions">
                    <span className="button button-gold">
                      {s.cta}
                      <ArrowRight size={18} />
                    </span>
                    {s.price && <strong>{s.price}</strong>}
                  </div>
                </div>
              </div>
            </a>
          </SwiperSlide>
        ))}
      </Swiper>
      {count > 1 && (
        <div
          className="journey-nav"
          role="group"
          aria-label="Slideshow controls"
        >
          <button
            aria-label="Previous slide"
            onClick={() => swiper?.slidePrev()}
          >
            <ChevronLeft size={18} />
          </button>
          <div className="journey-dots">
            {['Innova Crysta', ...slides.map((s) => s.title)].map(
              (title, i) => (
                <button
                  aria-label={'Show ' + title}
                  key={i}
                  aria-current={i === index}
                  onClick={() => swiper?.slideTo(i)}
                />
              ),
            )}
          </div>
          <button aria-label="Next slide" onClick={() => swiper?.slideNext()}>
            <ChevronRight size={18} />
          </button>
          <button
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            onClick={() => pause(!paused)}
          >
            <Icon size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
