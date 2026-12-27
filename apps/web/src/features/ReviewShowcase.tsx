import { useEffect, useState } from 'react';
import { BadgeCheck, X, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import './review-gallery.css';
type Review = { rating: number; body: string };
const dismissKey = 'laadli:reviews-dismissed';
export function ReviewShowcase() {
  const [reviews, setReviews] = useState<Review[]>([]),
    [index, setIndex] = useState(0),
    [ready, setReady] = useState(false),
    [dismissed, setDismissed] = useState(false),
    [paused, setPaused] = useState(false),
    [expanded, setExpanded] = useState(false);
  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(dismissKey) === '1');
    } catch {
      /* session storage optional */
    }
    let stop = false;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const r = await fetch('/api/v1/reviews', {
          cache: 'no-store',
          credentials: 'omit',
          signal,
        });
        if (!r.ok) throw Error('Reviews unavailable.');
        const result = (await r.json()) as { reviews: Review[] };
        if (!Array.isArray(result.reviews))
          throw Error('Invalid review response.');
        if (!stop && !signal.aborted)
          setReviews(
            result.reviews.filter(
              (r) =>
                Number.isInteger(r.rating) &&
                r.rating >= 1 &&
                r.rating <= 5 &&
                typeof r.body === 'string' &&
                r.body.trim().length > 0,
            ),
          );
      } catch {
        if (!stop && !signal.aborted) setReviews([]);
      }
    }
    void load();
    const refresh = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    const delay = setTimeout(() => {
      setReady(true);
    }, 6500);
    return () => {
      stop = true;
      controller?.abort();
      clearInterval(refresh);
      clearTimeout(delay);
    };
  }, []);
  useEffect(() => {
    if (!ready || dismissed || paused || reviews.length <= 1) return;
    const timer = setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % reviews.length);
    }, 10000);
    return () => clearInterval(timer);
  }, [ready, dismissed, paused, reviews.length]);
  const review = reviews[index % Math.max(1, reviews.length)];
  function close() {
    setDismissed(true);
    try {
      sessionStorage.setItem(dismissKey, '1');
    } catch {
      /* optional */
    }
  }
  function reviewCard(r: Review) {
    return (
      <>
        <div className="review-stars" aria-label={r.rating + ' out of 5 stars'}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star
              key={n}
              size={17}
              className={n <= r.rating ? 'filled' : ''}
              aria-hidden="true"
            />
          ))}
        </div>
        <p className="review-text">{r.body}</p>
        <span className="review-verified">
          <BadgeCheck size={17} aria-hidden="true" /> Verified completed trip
        </span>
      </>
    );
  }
  if (!reviews.length) return null;
  return (
    <section
      className="testimonials"
      id="testimonials"
      aria-label="Customer reviews"
    >
      <h3>What our travellers say</h3>
      <div className="review-list">
        {(expanded ? reviews : reviews.slice(0, 3)).map((r, i) => (
          <article className="review-card" key={i}>
            {reviewCard(r)}
          </article>
        ))}
      </div>
      {reviews.length > 3 && (
        <button
          type="button"
          className="button button-outline"
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? 'Show recent reviews' : 'See more reviews'}
        </button>
      )}
      {ready && !dismissed && review && (
        <aside
          className="review-popup"
          aria-label="Recent verified review"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocusCapture={() => setPaused(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
          }}
        >
          <header>
            <span>
              <BadgeCheck size={20} aria-hidden="true" />{' '}
              <strong>Traveller feedback</strong>
            </span>
            <button aria-label="Dismiss reviews" type="button" onClick={close}>
              <X size={20} />
            </button>
          </header>
          <div className="review-popup-body">{reviewCard(review)}</div>
          <footer>
            <a href="#testimonials" onClick={close}>
              Read customer reviews
            </a>
            {reviews.length > 1 && (
              <div>
                <button
                  aria-label="Previous review"
                  type="button"
                  onClick={() =>
                    setIndex((i) => (i + reviews.length - 1) % reviews.length)
                  }
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  aria-label="Next review"
                  type="button"
                  onClick={() => setIndex((i) => (i + 1) % reviews.length)}
                >
                  <ChevronRight size={20} />
                </button>
              </div>
            )}
          </footer>
        </aside>
      )}
    </section>
  );
}
