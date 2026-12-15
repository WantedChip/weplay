import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ThemeToggle } from '../ThemeToggle';
import {
  CafesBarsIllustration,
  DynamicMarketIllustration,
  SocialJukeboxIllustration,
} from './OnboardingIllustrations';

interface OnboardingCarouselProps {
  onComplete: () => void;
  onSkip: () => void;
}

interface SlideSpec {
  id: string;
  headline: string;
  subtitle: string;
  ctaLabel: string;
  renderIllustration: () => React.ReactNode;
}

const SLIDES: SlideSpec[] = [
  {
    id: 'social-jukebox',
    headline: 'The Social Jukebox',
    subtitle: 'Pick, queue, bid and vibe together with your table.',
    ctaLabel: 'Get Started',
    renderIllustration: () => <SocialJukeboxIllustration />,
  },
  {
    id: 'dynamic-market',
    headline: 'Dynamic Music Market',
    subtitle: 'Song prices move in real time based on crowd demand.',
    ctaLabel: 'Next',
    renderIllustration: () => <DynamicMarketIllustration />,
  },
  {
    id: 'cafes-bars',
    headline: 'Made for Cafés, Bars & Restobars',
    subtitle: 'A shared music experience for your crew.',
    ctaLabel: "Let's Play",
    renderIllustration: () => <CafesBarsIllustration />,
  },
];

export function OnboardingCarousel({ onComplete, onSkip }: OnboardingCarouselProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const pendingTargetRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollToSlide = useCallback((index: number, announceChange = true) => {
    const track = trackRef.current;
    const clamped = Math.max(0, Math.min(SLIDES.length - 1, index));
    pendingTargetRef.current = clamped;
    setActiveIndex(clamped);
    if (announceChange) {
      setAnnouncement(`Slide ${clamped + 1} of ${SLIDES.length}: ${SLIDES[clamped].headline}`);
    }
    if (track) {
      const targetLeft = clamped * track.clientWidth;
      track.scrollTo({ left: targetLeft });
    }
  }, []);

  const handleSettledScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const nearest = Math.max(
      0,
      Math.min(SLIDES.length - 1, Math.round(track.scrollLeft / track.clientWidth))
    );
    pendingTargetRef.current = null;
    setActiveIndex((prev) => {
      if (prev !== nearest) {
        setAnnouncement(`Slide ${nearest + 1} of ${SLIDES.length}: ${SLIDES[nearest].headline}`);
      }
      return nearest;
    });
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const onScroll = () => {
      if (pendingTargetRef.current !== null) return;
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (track.clientWidth === 0) return;
        const nearest = Math.max(
          0,
          Math.min(SLIDES.length - 1, Math.round(track.scrollLeft / track.clientWidth))
        );
        setActiveIndex((prev) => (prev === nearest ? prev : nearest));
      });

      if (!('onscrollend' in window)) {
        if (settleTimerRef.current !== null) globalThis.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = globalThis.setTimeout(handleSettledScroll, 120);
      }
    };

    track.addEventListener('scroll', onScroll, { passive: true });
    if ('onscrollend' in window) {
      track.addEventListener('scrollend', handleSettledScroll);
    }

    return () => {
      track.removeEventListener('scroll', onScroll);
      if ('onscrollend' in window) {
        track.removeEventListener('scrollend', handleSettledScroll);
      }
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
    };
  }, [handleSettledScroll]);

  const currentSlide = SLIDES[activeIndex];
  const isLastSlide = activeIndex === SLIDES.length - 1;

  const handlePrimaryCta = () => {
    if (isLastSlide) {
      onComplete();
    } else {
      scrollToSlide(activeIndex + 1);
    }
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-label="WePlay onboarding"
      className="flex flex-1 flex-col justify-between gap-6"
    >
      {/* Top Bar: Theme Toggle + Brand + Skip */}
      <div className="flex items-center justify-between gap-2">
        <ThemeToggle variant="compact" />
        <button
          type="button"
          onClick={onSkip}
          className="min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold text-[var(--wp-text-secondary)] transition-colors hover:bg-[var(--wp-bg-subtle)] hover:text-[var(--wp-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
        >
          Skip
        </button>
      </div>

      {/* Brand Wordmark (prominent like onboarding_screen_1.png) */}
      <div className="text-center">
        <span className="font-display text-2xl font-extrabold tracking-tight text-[var(--wp-text-primary)]">
          WePlay
        </span>
      </div>

      {/* Swipeable / Scroll-Snap Slides */}
      <div
        ref={trackRef}
        tabIndex={0}
        role="group"
        aria-label="Onboarding slides"
        className="wp-carousel-track flex-1 items-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--wp-accent)] rounded-2xl"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            scrollToSlide(Math.min(SLIDES.length - 1, activeIndex + 1));
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            scrollToSlide(Math.max(0, activeIndex - 1));
          }
        }}
      >
        {SLIDES.map((slide, idx) => (
          <div
            key={slide.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${idx + 1} of ${SLIDES.length}`}
            className="wp-carousel-slide flex flex-col items-center px-2 py-2 text-center"
          >
            <div className="flex min-h-[210px] w-full items-center justify-center">
              {slide.renderIllustration()}
            </div>
            <h1 className="mt-4 max-w-xs font-display text-3xl font-extrabold leading-tight tracking-tight text-[var(--wp-text-primary)]">
              {slide.headline}
            </h1>
            <p className="mt-3 max-w-[280px] text-sm leading-relaxed text-[var(--wp-text-secondary)]">
              {slide.subtitle}
            </p>
          </div>
        ))}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {/* Bottom Navigation: Dots + Primary Pill CTA */}
      <div className="space-y-5 pt-2">
        <nav aria-label="Choose onboarding slide" className="flex items-center justify-center gap-1.5">
          {SLIDES.map((slide, idx) => {
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={slide.id}
                type="button"
                aria-label={`Go to slide ${idx + 1}: ${slide.headline}`}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => scrollToSlide(idx)}
                className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-full p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className={`block h-2.5 rounded-full transition-all duration-200 ${
                    isCurrent
                      ? 'w-6 bg-[var(--wp-accent)]'
                      : 'w-2.5 bg-[var(--wp-border-strong)] hover:bg-[var(--wp-text-secondary)]'
                  }`}
                />
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          data-testid="onboarding-primary-cta"
          onClick={handlePrimaryCta}
          className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[var(--wp-accent)] px-6 py-3.5 text-base font-bold text-[var(--wp-accent-ink)] shadow-sm transition-colors hover:bg-[var(--wp-accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] cursor-pointer"
        >
          <span>{currentSlide.ctaLabel}</span>
          <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
