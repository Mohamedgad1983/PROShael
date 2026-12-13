// Performance optimization utilities
import { logger } from './logger';


// Debounce function for search and input handlers
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout | null = null;

  return function executedFunction(...args: Parameters<T>) {
    const later = () => {
      timeout = null;
      func(...args);
    };

    if (timeout) {
      clearTimeout(timeout);
    }
    timeout = setTimeout(later, wait);
  };
}

// Throttle function for scroll and resize handlers
export function throttle<T extends (...args: any[]) => any>(
  func: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle: boolean = false;

  return function executedFunction(...args: Parameters<T>) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => {
        inThrottle = false;
      }, limit);
    }
  };
}

// Virtual scrolling helper for large lists
export interface VirtualScrollOptions {
  items: any[];
  itemHeight: number;
  containerHeight: number;
  overscan?: number;
}

export function calculateVisibleRange(
  scrollTop: number,
  options: VirtualScrollOptions
) {
  const { items, itemHeight, containerHeight, overscan = 3 } = options;

  const startIndex = Math.max(
    0,
    Math.floor(scrollTop / itemHeight) - overscan
  );

  const endIndex = Math.min(
    items.length - 1,
    Math.ceil((scrollTop + containerHeight) / itemHeight) + overscan
  );

  return {
    startIndex,
    endIndex,
    visibleItems: items.slice(startIndex, endIndex + 1),
    offsetY: startIndex * itemHeight,
    totalHeight: items.length * itemHeight
  };
}

// Image lazy loading with intersection observer
export function lazyLoadImages(selector: string = 'img[data-src]') {
  const images = document.querySelectorAll<HTMLImageElement>(selector);

  if ('IntersectionObserver' in window) {
    const imageObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const img = entry.target as HTMLImageElement;
          const src = img.dataset.src;

          if (src) {
            img.src = src;
            img.removeAttribute('data-src');
            img.classList.add('loaded');
            observer.unobserve(img);
          }
        }
      });
    }, {
      rootMargin: '50px 0px',
      threshold: 0.01
    });

    images.forEach(img => imageObserver.observe(img));
  } else {
    // Fallback for older browsers
    images.forEach(img => {
      const src = img.dataset.src;
      if (src) {
        img.src = src;
        img.removeAttribute('data-src');
      }
    });
  }
}

// Measure component render performance
export function measurePerformance(componentName: string) {
  const startMark = `${componentName}-start`;
  const endMark = `${componentName}-end`;
  const measureName = `${componentName}-render`;

  return {
    start: () => {
      if (performance.mark) {
        performance.mark(startMark);
      }
    },
    end: () => {
      if (performance.mark && performance.measure) {
        performance.mark(endMark);
        performance.measure(measureName, startMark, endMark);

        const measure = performance.getEntriesByName(measureName)[0];
        if (measure) {
          logger.debug(`${componentName} rendered in ${measure.duration.toFixed(2)}ms`);
        }

        // Clean up marks
        performance.clearMarks(startMark);
        performance.clearMarks(endMark);
        performance.clearMeasures(measureName);
      }
    }
  };
}

// Request idle callback wrapper
export function whenIdle(callback: () => void, timeout: number = 2000) {
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(callback, { timeout });
  } else {
    setTimeout(callback, 0);
  }
}

// Prefetch data for anticipated user actions
export function prefetchData(urls: string[]) {
  if ('IntersectionObserver' in window && 'fetch' in window) {
    urls.forEach(url => {
      whenIdle(() => {
        fetch(url, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token') || ''}`
          }
        }).catch(() => {
          // Silently fail prefetch
        });
      });
    });
  }
}

// Memory management - clean up large objects
export function cleanupMemory(obj: any) {
  if (obj && typeof obj === 'object') {
    Object.keys(obj).forEach(key => {
      delete obj[key];
    });
  }
}

// Web access is admin-only; service workers/PWA caching are intentionally off.
export async function registerServiceWorker() {
  return null;
}

// Performance monitoring
export function initPerformanceMonitoring() {
  // Monitor Largest Contentful Paint
  if ('PerformanceObserver' in window) {
    try {
      const lcpObserver = new PerformanceObserver((entryList) => {
        const entries = entryList.getEntries();
        const lastEntry = entries[entries.length - 1] as any;
        logger.debug('LCP:', { value: `${lastEntry.renderTime || lastEntry.loadTime}ms` });
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (e) {
      // LCP observer not supported
    }

    // Monitor First Input Delay
    try {
      const fidObserver = new PerformanceObserver((entryList) => {
        const entries = entryList.getEntries();
        entries.forEach(entry => {
          // Type assertion for first-input entries
          const fidEntry = entry as any;
          if (fidEntry.processingStart) {
            const delay = fidEntry.processingStart - fidEntry.startTime;
            logger.debug('FID:', { delay: `${delay}ms` });
          }
        });
      });
      fidObserver.observe({ type: 'first-input', buffered: true });
    } catch (e) {
      // FID observer not supported
    }
  }

  // Monitor memory usage (if available)
  if ('memory' in performance) {
    setInterval(() => {
      const memInfo = (performance as any).memory;
      const usedMB = (memInfo.usedJSHeapSize / 1048576).toFixed(2);
      const totalMB = (memInfo.totalJSHeapSize / 1048576).toFixed(2);

      if (parseFloat(usedMB) > parseFloat(totalMB) * 0.9) {
        logger.warn(`High memory usage: ${usedMB}MB / ${totalMB}MB`);
      }
    }, 30000); // Check every 30 seconds
  }
}

const performanceUtils = {
  debounce,
  throttle,
  calculateVisibleRange,
  lazyLoadImages,
  measurePerformance,
  whenIdle,
  prefetchData,
  cleanupMemory,
  registerServiceWorker,
  initPerformanceMonitoring
};

export default performanceUtils;
