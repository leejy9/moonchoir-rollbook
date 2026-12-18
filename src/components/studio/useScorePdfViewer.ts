import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import {
  clampScale,
  computeFitScale,
  FIT_PADDING_PX,
  MAX_SCALE,
  mergePageDimensions,
  MIN_SCALE,
  stepZoomRatio,
  type PageDimensions,
  type ScoreFitMode,
} from '../../utils/pinchZoom';
import {
  resolveSpreadBounds,
  type ScoreNavMode,
  type ScoreSpreadMode,
} from '../../utils/scoreViewOptions';
import { attachScorePinchHandlers } from './scorePinchGesture';

export interface ViewerInstance {
  setDocument: (doc: PDFDocumentProxy | null) => void;
  currentPageNumber: number;
  currentScaleValue: string;
  currentScale: number;
  scrollMode: number;
  spreadMode: number;
  updateScale: (opts: { scaleFactor: number; origin?: [number, number]; drawingDelay?: number }) => void;
}

export interface UseScorePdfViewerOptions {
  storageUrl: string | null;
  containerRef: RefObject<HTMLDivElement | null>;
  viewerDivRef: RefObject<HTMLDivElement | null>;
  initialPage?: 'first' | 'last';
  fitMode: ScoreFitMode;
  navMode: ScoreNavMode;
  spreadMode: ScoreSpreadMode;
  onPageTurn: (direction: 'prev' | 'next') => void;
}

export interface UseScorePdfViewerResult {
  loading: boolean;
  error: boolean;
  numPages: number;
  currentPage: number;
  zoomRatio: number;
  fitMode: ScoreFitMode;
  navMode: ScoreNavMode;
  spreadMode: ScoreSpreadMode;
  handleZoomIn: () => void;
  handleZoomOut: () => void;
  handleResetZoom: () => void;
  goToPage: (pageNumber: number, direction?: 'prev' | 'next') => void;
}

interface DocLoadState {
  loading: boolean;
  error: boolean;
  numPages: number;
  currentPage: number;
}

function disposeCurrentDoc(
  viewerRef: RefObject<ViewerInstance | null>,
  pdfDocRef: RefObject<PDFDocumentProxy | null>,
  loadingTaskRef: RefObject<PDFDocumentLoadingTask | null>,
  pageDimsRef: RefObject<{ width: number; height: number } | null>,
  pagesReadyRef: RefObject<boolean>
): void {
  pagesReadyRef.current = false;
  if (viewerRef.current) {
    try {
      viewerRef.current.setDocument(null);
    } catch (err) {
      console.warn('[ScoreViewer] Failed to reset viewer document:', err);
    }
  }
  if (pdfDocRef.current) {
    try {
      void pdfDocRef.current.cleanup();
    } catch (err) {
      console.warn('[ScoreViewer] Failed to cleanup pdf document:', err);
    }
    pdfDocRef.current = null;
  }
  if (loadingTaskRef.current) {
    try {
      void loadingTaskRef.current.destroy();
    } catch (err) {
      console.warn('[ScoreViewer] Failed to destroy loading task:', err);
    }
    loadingTaskRef.current = null;
  }
  pageDimsRef.current = null;
}

export function useScorePdfViewer({
  storageUrl,
  containerRef,
  viewerDivRef,
  initialPage = 'first',
  fitMode,
  navMode,
  spreadMode,
  onPageTurn,
}: UseScorePdfViewerOptions): UseScorePdfViewerResult {
  const [prevUrl, setPrevUrl] = useState<string | null>(storageUrl);
  const [docState, setDocState] = useState<DocLoadState>({
    loading: Boolean(storageUrl),
    error: !storageUrl,
    numPages: 0,
    currentPage: 1,
  });

  if (prevUrl !== storageUrl) {
    setPrevUrl(storageUrl);
    setDocState({
      loading: Boolean(storageUrl),
      error: !storageUrl,
      numPages: 0,
      currentPage: 1,
    });
  }

  const [zoomRatio, setZoomRatio] = useState(1.0);

  const isMountedRef = useRef<boolean>(true);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const viewerInstanceRef = useRef<ViewerInstance | null>(null);
  const baseScaleRef = useRef<number>(1.0);
  const pageDimsRef = useRef<{ width: number; height: number } | null>(null);
  const pagesReadyRef = useRef(false);
  const fitModeRef = useRef<ScoreFitMode>(fitMode);
  const navModeRef = useRef<ScoreNavMode>(navMode);
  const spreadModeRef = useRef<ScoreSpreadMode>(spreadMode);
  const zoomRatioRef = useRef<number>(1.0);
  const initialPageRef = useRef<'first' | 'last'>(initialPage);
  const loadSeqRef = useRef<number>(0);
  const turnCounterRef = useRef(0);

  useEffect(() => {
    zoomRatioRef.current = zoomRatio;
  }, [zoomRatio]);

  useEffect(() => {
    initialPageRef.current = initialPage;
  }, [initialPage]);

  const applyBaseScale = useCallback(
    (mode: ScoreFitMode, targetRatio: number = 1.0) => {
      const viewer = viewerInstanceRef.current;
      const container = containerRef.current;
      if (!viewer) return;

      const dims = pageDimsRef.current;
      let nextBase = baseScaleRef.current || 1.0;
      const spreadColumns =
        spreadModeRef.current === 'double' && (pdfDocRef.current?.numPages ?? 0) > 1 ? 2 : 1;

      if (dims && container && container.clientWidth > 0) {
        nextBase = computeFitScale(
          dims.width,
          dims.height,
          container.clientWidth,
          container.clientHeight,
          mode,
          FIT_PADDING_PX,
          spreadColumns
        );
      } else {
        viewer.currentScaleValue = mode;
        nextBase = viewer.currentScale || 1.0;
      }

      baseScaleRef.current = nextBase;
      const clampedRatio = clampScale(targetRatio, MIN_SCALE, MAX_SCALE);
      viewer.currentScale = nextBase * clampedRatio;
      if (clampedRatio <= 1.01 && container) {
        container.scrollLeft = 0;
      }
      zoomRatioRef.current = clampedRatio;
      setZoomRatio(clampedRatio);
    },
    [containerRef]
  );

  // Load/switch PDF document while reusing a single PDFViewer instance (iOS memory safety)
  useEffect(() => {
    const seq = ++loadSeqRef.current;
    let isCancelled = false;
    const container = containerRef.current;
    const innerDiv = viewerDivRef.current;

    disposeCurrentDoc(viewerInstanceRef, pdfDocRef, loadingTaskRef, pageDimsRef, pagesReadyRef);
    if (!storageUrl || !container || !innerDiv) return;

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        // 필수: pdf_viewer.mjs는 불러오는 순간 globalThis.pdfjsLib에서 값을 꺼낸다(6.5.438 기준 91행).
        (globalThis as { pdfjsLib?: typeof pdfjs }).pdfjsLib = pdfjs;
        const viewerMod = await import('pdfjs-dist/web/pdf_viewer.mjs');
        await import('pdfjs-dist/web/pdf_viewer.css');
        pdfjs.GlobalWorkerOptions.workerSrc = (
          await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        ).default;

        if (isCancelled || loadSeqRef.current !== seq) return;

        if (!viewerInstanceRef.current) {
          const eventBus = new viewerMod.EventBus();
          const viewer = new viewerMod.PDFViewer({
            container,
            viewer: innerDiv,
            eventBus,
            textLayerMode: 0,
            annotationMode: 0,
            removePageBorders: true,
            maxCanvasPixels: 16_000_000,
          });
          viewerInstanceRef.current = viewer;

          // Persistent listeners across piece switches: guard with mount-lifetime & active doc refs
          eventBus.on('pagesinit', () => {
            if (!isMountedRef.current || !pdfDocRef.current) return;
            pagesReadyRef.current = true;
            const activeDoc = pdfDocRef.current;
            viewer.scrollMode = navModeRef.current === 'page' ? 3 : 0;
            viewer.spreadMode =
              spreadModeRef.current === 'double' && activeDoc.numPages > 1 ? 1 : 0;
            applyBaseScale(fitModeRef.current, 1.0);
            const targetPage =
              initialPageRef.current === 'last'
                ? resolveSpreadBounds(
                    activeDoc.numPages,
                    activeDoc.numPages,
                    spreadModeRef.current
                  ).startPage
                : 1;
            if (targetPage > 1) viewer.currentPageNumber = targetPage;
            setDocState((prev) => ({ ...prev, currentPage: targetPage }));
          });

          eventBus.on('pagechanging', (e: { pageNumber: number }) => {
            if (!isMountedRef.current || !pdfDocRef.current) return;
            setDocState((prev) => ({ ...prev, currentPage: e.pageNumber }));
          });
        }

        const task = pdfjs.getDocument({ url: storageUrl });
        loadingTaskRef.current = task;
        const doc = await task.promise;
        if (isCancelled || loadSeqRef.current !== seq) {
          void task.destroy();
          return;
        }

        try {
          // Inspect up to 30 pages so mixed-size PDFs (narrow cover + wide spread) never clip
          const inspectCount = Math.min(doc.numPages || 1, 30);
          const dimsList: PageDimensions[] = [];
          for (let pageNo = 1; pageNo <= inspectCount; pageNo++) {
            const pageProxy = await doc.getPage(pageNo);
            // PDFViewer multiplies currentScale by PixelsPerInch.PDF_TO_CSS_UNITS (96 / 72)
            const vp = pageProxy.getViewport({ scale: 96 / 72 });
            dimsList.push({ width: vp.width, height: vp.height });
          }
          pageDimsRef.current = mergePageDimensions(dimsList);
        } catch {
          pageDimsRef.current = null;
        }

        if (isCancelled || loadSeqRef.current !== seq) {
          void doc.cleanup();
          return;
        }

        pdfDocRef.current = doc;
        pagesReadyRef.current = false;
        viewerInstanceRef.current.setDocument(doc);
        const targetPage =
          initialPageRef.current === 'last'
            ? resolveSpreadBounds(doc.numPages, doc.numPages, spreadModeRef.current).startPage
            : 1;
        setDocState({
          loading: false,
          error: false,
          numPages: doc.numPages,
          currentPage: targetPage,
        });
      } catch (err) {
        console.warn('[ScoreViewer] Failed to load PDF:', err);
        if (!isCancelled && loadSeqRef.current === seq) {
          setDocState({
            loading: false,
            error: true,
            numPages: 0,
            currentPage: 1,
          });
        }
      }
    })();

    return () => {
      isCancelled = true;
      disposeCurrentDoc(viewerInstanceRef, pdfDocRef, loadingTaskRef, pageDimsRef, pagesReadyRef);
    };
  }, [storageUrl, containerRef, viewerDivRef, applyBaseScale]);

  useLayoutEffect(() => {
    fitModeRef.current = fitMode;
    navModeRef.current = navMode;
    spreadModeRef.current = spreadMode;
    if (!pagesReadyRef.current || !viewerInstanceRef.current || !pdfDocRef.current) return;
    viewerInstanceRef.current.scrollMode = navMode === 'page' ? 3 : 0;
    viewerInstanceRef.current.spreadMode =
      spreadMode === 'double' && pdfDocRef.current.numPages > 1 ? 1 : 0;
    applyBaseScale(fitMode, 1.0);
  }, [applyBaseScale, fitMode, navMode, spreadMode]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      viewerInstanceRef.current = null;
    };
  }, []);

  // Re-fit on orientation / viewport resize when not manually zoomed
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!pagesReadyRef.current || !viewerInstanceRef.current || !pdfDocRef.current) return;
      if (Math.abs(zoomRatioRef.current - 1.0) <= 0.02) {
        applyBaseScale(fitModeRef.current, 1.0);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, applyBaseScale]);

  // Touch pinch-to-zoom (0.5x ~ 3.0x) and double-tap toggle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return attachScorePinchHandlers({
      container,
      viewerRef: viewerInstanceRef,
      baseScaleRef,
      zoomRatioRef,
      navMode,
      onZoomRatioChange: (nextRatio) => {
        zoomRatioRef.current = nextRatio;
        setZoomRatio(nextRatio);
      },
      onPageTurn,
    });
  }, [containerRef, navMode, onPageTurn]);

  const applyStepZoom = useCallback((direction: 'in' | 'out') => {
    const viewer = viewerInstanceRef.current;
    if (!viewer) return;
    const base = baseScaleRef.current || 1.0;
    const nextRatio = stepZoomRatio(zoomRatioRef.current, direction);
    viewer.currentScale = base * nextRatio;
    zoomRatioRef.current = nextRatio;
    setZoomRatio(nextRatio);
  }, []);

  const handleZoomIn = useCallback(() => applyStepZoom('in'), [applyStepZoom]);
  const handleZoomOut = useCallback(() => applyStepZoom('out'), [applyStepZoom]);

  const handleResetZoom = useCallback(() => {
    applyBaseScale(fitModeRef.current, 1.0);
  }, [applyBaseScale]);

  const animatePageTurn = useCallback(
    (direction: 'prev' | 'next') => {
      if (navModeRef.current !== 'page') return;
      const viewer = viewerDivRef.current;
      if (!viewer) return;
      const className = direction === 'next' ? 'score-page-turn-next' : 'score-page-turn-prev';
      viewer.classList.remove('score-page-turn-next', 'score-page-turn-prev');
      void viewer.offsetWidth;
      turnCounterRef.current += 1;
      viewer.dataset.scorePageTurn = String(turnCounterRef.current);
      viewer.classList.add(className);
    },
    [viewerDivRef]
  );

  const { loading, error, numPages, currentPage } = docState;

  const goToPage = useCallback(
    (pageNumber: number, direction?: 'prev' | 'next') => {
      const viewer = viewerInstanceRef.current;
      if (!pagesReadyRef.current || !viewer || numPages <= 0) return;
      const target = Math.max(1, Math.min(numPages, pageNumber));
      if (direction) animatePageTurn(direction);
      viewer.currentPageNumber = target;
      setDocState((prev) => ({ ...prev, currentPage: target }));
    },
    [animatePageTurn, numPages]
  );

  return {
    loading,
    error,
    numPages,
    currentPage,
    zoomRatio,
    fitMode,
    navMode,
    spreadMode,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    goToPage,
  };
}
