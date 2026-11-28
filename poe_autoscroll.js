// ==UserScript==
// @name         Poe.com Middle-Click & Keyboard Autoscroll
// @namespace    http://tampermonkey.net/
// @version      3.1
// @description  Robust middle-click/keyboard autoscrolling for poe.com with persistent "Invincible Mode", updated for current Poe HTML.
// @author       Your Name
// @match        https://poe.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    if (window.__poeAutoscrollInitialized) return;
    window.__poeAutoscrollInitialized = true;

    // --- Configuration ---
    const CONFIG = {
        // Ignore all mouse clicks for deactivation so scrolling stays locked on.
        INVINCIBLE_MODE: true,

        // Set to false to make autoscroll literally impossible to turn off even via TOGGLE_SCROLL_KEY.
        ALLOW_KEY_TOGGLE_OFF: true,

        // Allow Escape to stop autoscrolling. Keep false so closing Poe modals/menus with Escape
        // neither breaks Poe's UI nor stops autoscrolling.
        ALLOW_ESCAPE_TO_STOP: false,

        // Pixels scrolled per 60Hz frame per pixel of vertical cursor distance from the anchor.
        SCROLL_SENSITIVITY: 0.15,

        // Neutral zone (in px) around the anchor Y position where scroll speed stays 0.
        DEADZONE_PX: 6,

        // Key to start/toggle autoscrolling (e.g., 'F2', '`', 'ScrollLock').
        TOGGLE_SCROLL_KEY: 'F2',

        // Ignore synthetic/programmatic mouse & keyboard events from other scripts/scrapers.
        IGNORE_PROGRAMMATIC_EVENTS: true,

        // Allow middle-clicking <a href="..."> links to open in a new tab as usual.
        ALLOW_MIDDLE_CLICK_LINKS: true,

        // Display a small non-interactive marker at the neutral anchor point while active.
        SHOW_ANCHOR_INDICATOR: true
    };
    // ---------------------

    // Ordered from current Poe DOM hooks to legacy fallbacks.
    const SCROLL_CONTAINER_SELECTORS = [
        '[data-chat-scroller]',
        '[class*="ChatMessagesScrollWrapper_scrollableContainerWrapper"]',
        '[data-chat-scroll-host]',
        '[class*="ChatPageMainColumn_scrollSectionOverflow"]',
        '[data-testid="chat-scroll-container"]',
        '[class*="ChatMessagesScrollWrapper_"][class*="scroll"]',
        '[class*="scrollable-y"]'
    ];

    // --- State Variables ---
    let isAutoScrolling = false;
    let scrollContainer = null;
    let initialX = 0;
    let initialY = 0;
    let scrollSpeed = 0;
    let subPixelRemainder = 0;
    let rafId = null;
    let lastFrameTime = null;
    let lastContainerCheckTime = 0;
    let suppressNextAuxClick = false;

    let lastMouseX = Math.round(window.innerWidth / 2);
    let lastMouseY = Math.round(window.innerHeight / 2);

    let cursorStyleEl = null;
    let anchorIndicatorEl = null;

    function isTrustedEvent(event) {
        return !CONFIG.IGNORE_PROGRAMMATIC_EVENTS || Boolean(event && event.isTrusted);
    }

    function isMouseLikeEvent(event) {
        if (!event) return false;
        if (typeof MouseEvent !== 'undefined' && event instanceof MouseEvent) return true;
        return typeof event.type === 'string' && (
            event.type.startsWith('mouse') ||
            event.type.startsWith('pointer') ||
            event.type.startsWith('click') ||
            event.type === 'auxclick'
        );
    }

    function isEditableElement(el) {
        if (!(el instanceof Element)) return false;
        if (el.isContentEditable) return true;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    }

    function isLinkElement(target) {
        return target instanceof Element && Boolean(target.closest('a[href]'));
    }

    function isCssScrollable(el) {
        if (!(el instanceof Element)) return false;
        const overflowY = window.getComputedStyle(el).overflowY;
        return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
    }

    function findScrollContainer(originEl = null) {
        const knownCandidates = [];
        const seen = new Set();

        for (const selector of SCROLL_CONTAINER_SELECTORS) {
            const matches = document.querySelectorAll(selector);
            for (const el of matches) {
                if (!seen.has(el)) {
                    seen.add(el);
                    knownCandidates.push(el);
                }
            }
        }

        // Pass 1: Known Poe chat scroller that is CSS-scrollable and actively overflowing.
        for (const el of knownCandidates) {
            if (isCssScrollable(el) && el.scrollHeight > el.clientHeight + 1) {
                return el;
            }
        }

        // Pass 2: Known Poe chat scroller that is CSS-scrollable (e.g., short chat before messages overflow).
        for (const el of knownCandidates) {
            if (isCssScrollable(el) && el.clientHeight > 0) {
                return el;
            }
        }

        // Pass 3: Non-chat Poe pages (/chats, /explore, /leaderboard, /settings) or renamed classes.
        let ancestor = originEl instanceof Element ? originEl : null;
        while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
            if (isCssScrollable(ancestor) && ancestor.clientHeight >= 150 && ancestor.scrollHeight > ancestor.clientHeight + 1) {
                return ancestor;
            }
            ancestor = ancestor.parentElement;
        }

        const mainEl = document.querySelector('main[class*="SidebarLayout_main"], main');
        if (mainEl) {
            if (isCssScrollable(mainEl) && mainEl.scrollHeight > mainEl.clientHeight + 1) {
                return mainEl;
            }
            const descendants = mainEl.querySelectorAll('div, section');
            for (const el of descendants) {
                if (isCssScrollable(el) && el.clientHeight >= 150 && el.scrollHeight > el.clientHeight + 1) {
                    return el;
                }
            }
        }

        return document.scrollingElement || document.documentElement;
    }

    function showVisualFeedback(x, y) {
        if (!CONFIG.INVINCIBLE_MODE && !cursorStyleEl) {
            cursorStyleEl = document.createElement('style');
            cursorStyleEl.textContent = '* { cursor: all-scroll !important; }';
            (document.head || document.documentElement).appendChild(cursorStyleEl);
        }

        if (CONFIG.SHOW_ANCHOR_INDICATOR) {
            if (!anchorIndicatorEl) {
                anchorIndicatorEl = document.createElement('div');
                anchorIndicatorEl.setAttribute('aria-hidden', 'true');
                Object.assign(anchorIndicatorEl.style, {
                    position: 'fixed',
                    width: '20px',
                    height: '20px',
                    marginLeft: '-10px',
                    marginTop: '-10px',
                    borderRadius: '50%',
                    border: '2px solid rgba(120, 120, 130, 0.85)',
                    backgroundColor: 'rgba(255, 255, 255, 0.75)',
                    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.3)',
                    pointerEvents: 'none',
                    zIndex: '2147483647',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                });
                const dot = document.createElement('div');
                Object.assign(dot.style, {
                    width: '4px',
                    height: '4px',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(60, 60, 70, 0.9)'
                });
                anchorIndicatorEl.appendChild(dot);
            }
            anchorIndicatorEl.style.left = `${x}px`;
            anchorIndicatorEl.style.top = `${y}px`;
            if (!anchorIndicatorEl.isConnected) {
                document.documentElement.appendChild(anchorIndicatorEl);
            }
        }
    }

    function hideVisualFeedback() {
        if (cursorStyleEl) {
            cursorStyleEl.remove();
            cursorStyleEl = null;
        }
        if (anchorIndicatorEl) {
            anchorIndicatorEl.remove();
        }
    }

    function updateScrollSpeed(currentY) {
        const deltaY = currentY - initialY;
        if (Math.abs(deltaY) <= CONFIG.DEADZONE_PX) {
            scrollSpeed = 0;
        } else {
            const effectiveDelta = deltaY > 0
                ? deltaY - CONFIG.DEADZONE_PX
                : deltaY + CONFIG.DEADZONE_PX;
            scrollSpeed = effectiveDelta * CONFIG.SCROLL_SENSITIVITY;
        }
    }

    function scrollStep(timestamp) {
        if (!isAutoScrolling) {
            rafId = null;
            return;
        }

        // Re-bind container if Poe unmounted the chat view (SPA navigation) or layout changed.
        if (
            !scrollContainer ||
            !scrollContainer.isConnected ||
            timestamp - lastContainerCheckTime > 500
        ) {
            const originEl = document.elementFromPoint(lastMouseX, lastMouseY);
            scrollContainer = findScrollContainer(originEl);
            lastContainerCheckTime = timestamp;
        }

        if (lastFrameTime === null) {
            lastFrameTime = timestamp;
        }

        // Normalize speed to 60Hz and cap elapsed time at 100ms to prevent jumps after tab switches.
        const elapsed = Math.min(Math.max(timestamp - lastFrameTime, 0), 100);
        lastFrameTime = timestamp;

        if (scrollContainer && scrollSpeed !== 0) {
            const dtFactor = elapsed / (1000 / 60);
            const totalMove = scrollSpeed * dtFactor + subPixelRemainder;
            const intMove = Math.trunc(totalMove);
            subPixelRemainder = totalMove - intMove;

            if (intMove !== 0) {
                try {
                    scrollContainer.scrollBy({ top: intMove, behavior: 'instant' });
                } catch {
                    scrollContainer.scrollTop += intMove;
                }
            }
        } else {
            subPixelRemainder = 0;
        }

        rafId = window.requestAnimationFrame(scrollStep);
    }

    function startAutoScroll(startX, startY, originEl = null) {
        if (isAutoScrolling) return;

        scrollContainer = findScrollContainer(originEl);
        if (!scrollContainer) {
            console.warn('Poe Autoscroll: Could not find a scrollable container.');
            return;
        }

        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }

        isAutoScrolling = true;
        initialX = startX;
        initialY = startY;
        scrollSpeed = 0;
        subPixelRemainder = 0;
        lastFrameTime = null;
        lastContainerCheckTime = performance.now();

        showVisualFeedback(initialX, initialY);
        rafId = window.requestAnimationFrame(scrollStep);

        console.log(
            CONFIG.INVINCIBLE_MODE
                ? 'Poe Autoscroll: Activated (Invincible Mode).'
                : 'Poe Autoscroll: Activated.'
        );
    }

    function stopAutoScroll(event) {
        if (!isAutoScrolling) return;
        if (event && !isTrustedEvent(event)) return;
        if (CONFIG.INVINCIBLE_MODE && isMouseLikeEvent(event)) return;

        isAutoScrolling = false;
        scrollSpeed = 0;
        subPixelRemainder = 0;
        lastFrameTime = null;

        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }

        hideVisualFeedback();
        console.log('Poe Autoscroll: Deactivated.');
    }

    function handleMouseMove(event) {
        if (!isTrustedEvent(event)) return;
        lastMouseX = event.clientX;
        lastMouseY = event.clientY;

        if (isAutoScrolling) {
            updateScrollSpeed(event.clientY);
        }
    }

    function handleMouseDown(event) {
        if (!isTrustedEvent(event)) return;

        if (event.button === 1) {
            if (!isAutoScrolling) {
                if (CONFIG.ALLOW_MIDDLE_CLICK_LINKS && isLinkElement(event.target)) {
                    return;
                }
                suppressNextAuxClick = true;
                event.preventDefault();
                event.stopPropagation();
                startAutoScroll(event.clientX, event.clientY, event.target);
                return;
            }

            if (CONFIG.INVINCIBLE_MODE) {
                if (!(CONFIG.ALLOW_MIDDLE_CLICK_LINKS && isLinkElement(event.target))) {
                    suppressNextAuxClick = true;
                    event.preventDefault();
                }
                return;
            }

            suppressNextAuxClick = true;
            event.preventDefault();
            event.stopPropagation();
            stopAutoScroll(event);
            return;
        }

        suppressNextAuxClick = false;

        if (isAutoScrolling && !CONFIG.INVINCIBLE_MODE) {
            stopAutoScroll(event);
        }
    }

    function handleAuxClick(event) {
        if (event.button === 1 && suppressNextAuxClick) {
            suppressNextAuxClick = false;
            event.preventDefault();
            event.stopPropagation();
        }
    }

    function handleKeyDown(event) {
        if (event.repeat) return;
        if (!isTrustedEvent(event)) return;

        if (CONFIG.TOGGLE_SCROLL_KEY && event.key === CONFIG.TOGGLE_SCROLL_KEY) {
            const isPrintableKey =
                event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;
            if (
                isPrintableKey &&
                (isEditableElement(event.target) || isEditableElement(document.activeElement))
            ) {
                return;
            }

            if (isAutoScrolling) {
                if (!CONFIG.ALLOW_KEY_TOGGLE_OFF) return;
                event.preventDefault();
                event.stopPropagation();
                stopAutoScroll(event);
            } else {
                event.preventDefault();
                event.stopPropagation();
                const originEl = document.elementFromPoint(lastMouseX, lastMouseY);
                startAutoScroll(lastMouseX, lastMouseY, originEl);
            }
            return;
        }

        if (isAutoScrolling && CONFIG.ALLOW_ESCAPE_TO_STOP && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            stopAutoScroll(event);
        }
    }

    // Attach persistent listeners once (never prematurely detached on stop).
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mousedown', handleMouseDown, { capture: true });
    window.addEventListener('auxclick', handleAuxClick, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });

    console.log(
        `Poe Autoscroll v3.1 loaded. Middle-click or press '${CONFIG.TOGGLE_SCROLL_KEY}' to scroll.`
    );
})();