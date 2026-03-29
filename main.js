if (!customElements.get('type-writer')) {
    class TypeWriter extends HTMLElement {
        constructor() {
            super();
            this._items = [];
            this._running = false;
            this._paused = false;
            this._idx = 0;
            this._timeout = null;
        }

        connectedCallback() {
            this._speed = Number(this.getAttribute('speed')) || 72;
            this._autostart = this.getAttribute('autostart') !== 'false';
            this._respectMotion = this.getAttribute('respect-motion-preference') === 'true';
            this._reducedMotion =
                this._respectMotion &&
                window.matchMedia('(prefers-reduced-motion: reduce)').matches;

            this._original = document.createDocumentFragment();
            this._original.append(...[...this.childNodes].map((node) => node.cloneNode(true)));

            this.textContent = '';
            this._container = document.createElement('div');
            this._container.className = 'type-writer-container';
            this._container.setAttribute('role', 'region');
            this._container.setAttribute('aria-live', 'polite');

            const label = this.getAttribute('aria-label');
            if (label) {
                this._container.setAttribute('aria-label', label);
            }

            this.appendChild(this._container);
            this._buildInstructions();

            if (this._autostart) {
                this.start();
            }
        }

        disconnectedCallback() {
            this._stop();
        }

        _stop() {
            if (this._timeout) {
                clearTimeout(this._timeout);
                this._timeout = null;
            }
            this._running = false;
        }

        _buildInstructions() {
            const items = [];

            const walk = (node, parent, inPre = false) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    const raw = node.textContent || '';
                    if (!inPre && !/\S/.test(raw)) {
                        return;
                    }

                    const text = inPre ? raw : raw.replace(/\s+/g, ' ');
                    for (const char of text) {
                        items.push({ type: 'char', value: char, parent });
                    }
                    return;
                }

                if (node.nodeType !== Node.ELEMENT_NODE) {
                    return;
                }

                const clone = node.cloneNode(false);
                items.push({ type: 'open', node: clone, parent });
                [...node.childNodes].forEach((child) => {
                    walk(child, clone, inPre || node.nodeName === 'PRE');
                });
                items.push({ type: 'close', node: clone });
            };

            [...this._original.childNodes].forEach((child) => walk(child, this._container));
            this._items = items;
        }

        _appendCharacter(parent, value) {
            const last = parent.lastChild;
            if (last && last.nodeType === Node.TEXT_NODE) {
                last.textContent += value;
            } else {
                parent.appendChild(document.createTextNode(value));
            }
        }

        _tick() {
            if (!this._running || this._paused) {
                return;
            }

            if (this._idx >= this._items.length) {
                this._running = false;
                this.dispatchEvent(new CustomEvent('complete'));
                return;
            }

            const item = this._items[this._idx];
            if (item.type === 'open') {
                item.parent.appendChild(item.node);
            } else if (item.type === 'char') {
                this._appendCharacter(item.parent, item.value);
            }

            this._idx += 1;
            const delay = item.type === 'char' ? Math.max(10, Math.round(1000 / this._speed)) : 0;
            this._timeout = setTimeout(() => this._tick(), delay);
        }

        start() {
            this.reset();

            if (this._reducedMotion) {
                this.complete();
                return;
            }

            this._running = true;
            this._paused = false;
            this.dispatchEvent(new CustomEvent('start'));
            this._tick();
        }

        pause() {
            if (!this._running || this._paused) {
                return;
            }
            this._paused = true;
            this._stop();
            this.dispatchEvent(new CustomEvent('pause'));
        }

        resume() {
            if (!this._paused) {
                return;
            }
            this._paused = false;
            this._running = true;
            this.dispatchEvent(new CustomEvent('resume'));
            this._tick();
        }

        complete() {
            this._stop();
            this._paused = false;
            this._container.textContent = '';
            const clone = this._original.cloneNode(true);
            this._container.append(...clone.childNodes);
            this._idx = this._items.length;
            this.dispatchEvent(new CustomEvent('complete'));
        }

        reset() {
            this._stop();
            this._paused = false;
            this._idx = 0;
            if (this._container) {
                this._container.textContent = '';
            }
            this.dispatchEvent(new CustomEvent('reset'));
        }

        setText(html) {
            const temp = document.createElement('div');
            temp.innerHTML = html;
            this._original = document.createDocumentFragment();
            this._original.append(...[...temp.childNodes].map((node) => node.cloneNode(true)));
            this._buildInstructions();
            this.start();
        }
    }

    customElements.define('type-writer', TypeWriter);
}

const SCROLLBAR_OFFSET = 7;
const SCROLLBAR_EXTRA_INSET = 2;
const SCROLLBAR_MIN_START_RATIO = 0.8;
const SCROLLBAR_MIN_THUMB = 20;
const SCROLLBAR_SEGMENTS = 50;

document.querySelectorAll('[data-scrollbar]').forEach((container) => {
    initCurvedScrollbar(container);
});

function initCurvedScrollbar(container) {
    const content = container.querySelector('.scroll-content');
    if (!content) {
        return;
    }

    const isCoarsePointer =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
    const minThumbLength = isCoarsePointer ? 48 : SCROLLBAR_MIN_THUMB;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('scrollbar-svg');
    svg.setAttribute('aria-hidden', 'true');

    const trackPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    trackPath.classList.add('scrollbar-track');

    const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    hitPath.classList.add('scrollbar-hit');

    const thumbPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    thumbPath.classList.add('scrollbar-thumb');

    svg.appendChild(trackPath);
    svg.appendChild(hitPath);
    svg.appendChild(thumbPath);
    container.appendChild(svg);

    let pathLength = 0;
    let thumbLength = minThumbLength;
    let dragging = false;
    let pointerId = null;
    let dragTarget = null;
    let rafId = null;

    const scheduleUpdate = () => {
        if (rafId !== null) {
            return;
        }

        rafId = window.requestAnimationFrame(() => {
            rafId = null;
            updatePath();
        });
    };

    const setDraggingState = (isDragging) => {
        dragging = isDragging;
        svg.classList.toggle('is-active', isDragging);
        thumbPath.classList.toggle('is-dragging', isDragging);
        container.classList.toggle('is-scrollbar-dragging', isDragging);
        document.body.classList.toggle('is-scrollbar-dragging', isDragging);
    };

    const updatePath = () => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        const computedRadius = parseFloat(getComputedStyle(container).borderTopRightRadius) || 0;

        const effectiveRadius = Math.max(computedRadius - SCROLLBAR_OFFSET, 0);
        const trackX = w - SCROLLBAR_OFFSET;
        const topY = SCROLLBAR_OFFSET;
        const bottomY = h - SCROLLBAR_OFFSET;
        const cornerX = trackX - effectiveRadius;
        const minStartX = w * SCROLLBAR_MIN_START_RATIO;

        let startX = trackX - effectiveRadius * SCROLLBAR_EXTRA_INSET;
        if (startX < minStartX) {
            startX = minStartX;
        }
        if (startX > cornerX) {
            startX = cornerX;
        }

        const hasOverflow = content.scrollHeight > content.clientHeight + 1;
        svg.style.opacity = hasOverflow ? '1' : '0';

        const d = [
            `M ${startX} ${topY}`,
            `L ${cornerX} ${topY}`,
            `A ${effectiveRadius} ${effectiveRadius} 0 0 1 ${trackX} ${topY + effectiveRadius}`,
            `L ${trackX} ${bottomY - effectiveRadius}`,
            `A ${effectiveRadius} ${effectiveRadius} 0 0 1 ${cornerX} ${bottomY}`,
            `L ${startX} ${bottomY}`,
        ].join(' ');

        trackPath.setAttribute('d', d);
        hitPath.setAttribute('d', d);

        pathLength = trackPath.getTotalLength() || 0;
        const ratio = content.scrollHeight > 0 ? content.clientHeight / content.scrollHeight : 1;
        thumbLength = Math.max(minThumbLength, pathLength * ratio);

        updateThumb();
    };

    const updateThumb = () => {
        if (!pathLength) {
            thumbPath.setAttribute('d', '');
            return;
        }

        const scrollableHeight = content.scrollHeight - content.clientHeight || 1;
        const scrollRatio = content.scrollTop / scrollableHeight;
        const startOffset = (pathLength - thumbLength) * scrollRatio;
        const endOffset = startOffset + thumbLength;

        const points = [];
        for (let i = 0; i <= SCROLLBAR_SEGMENTS; i += 1) {
            const t = startOffset + ((endOffset - startOffset) / SCROLLBAR_SEGMENTS) * i;
            const point = trackPath.getPointAtLength(t);
            points.push(`${point.x} ${point.y}`);
        }

        if (!points.length) {
            thumbPath.setAttribute('d', '');
            return;
        }

        const segmentD = `M ${points[0]} ${points.slice(1).map((pt) => `L ${pt}`).join(' ')}`;
        thumbPath.setAttribute('d', segmentD);
    };

    const updateFromPointer = (event) => {
        const rect = container.getBoundingClientRect();
        let ratio = (event.clientY - rect.top) / rect.height;
        ratio = Math.max(0, Math.min(1, ratio));
        content.scrollTop = ratio * (content.scrollHeight - content.clientHeight);
        updateThumb();
    };

    const beginDrag = (event) => {
        event.preventDefault();
        pointerId = event.pointerId;
        dragTarget = event.currentTarget;
        setDraggingState(true);
        try {
            dragTarget.setPointerCapture(pointerId);
        } catch {}
        updateFromPointer(event);
    };

    thumbPath.addEventListener('pointerdown', beginDrag);
    hitPath.addEventListener('pointerdown', beginDrag);

    window.addEventListener('pointermove', (event) => {
        if (!dragging || event.pointerId !== pointerId) {
            return;
        }

        updateFromPointer(event);
    });

    const releaseThumb = (event) => {
        if (!dragging || event.pointerId !== pointerId) {
            return;
        }

        setDraggingState(false);
        try {
            dragTarget?.releasePointerCapture(pointerId);
        } catch {}
        pointerId = null;
        dragTarget = null;
    };

    window.addEventListener('pointerup', releaseThumb);
    window.addEventListener('pointercancel', releaseThumb);

    content.addEventListener('scroll', updateThumb, { passive: true });
    window.addEventListener('resize', updatePath);

    if (typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(scheduleUpdate);
        observer.observe(content, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    }

    updatePath();
}

const editorialSlider = document.querySelector('[data-editorial-slider]');
if (editorialSlider) {
    initEditorialSlider(editorialSlider);
}

function initEditorialSlider(root) {
    const data = [
        {
            eyebrow: 'Project I',
            name: ['Archive', 'Signal'],
            subtitle: '// Dashboard UI with structured data hierarchy',
            dotLabel: 'Archive Signal',
            details: {
                focus: 'Dashboard UI',
                layout: 'Split grid',
                tone: 'Quiet bold',
                role: 'Lead designer',
            },
            notes: [
                {
                    text: 'Built around a split-grid layout that balances dense data displays with clear visual hierarchy and breathing room.',
                    attr: 'Design approach',
                },
                {
                    text: 'Monospaced type for data and serif headlines create a confident editorial voice without sacrificing usability.',
                    attr: 'Typography',
                },
                {
                    text: 'Designed to scale from a compact overview to full-detail views while maintaining layout consistency.',
                    attr: 'Scalability',
                },
            ],
        },
        {
            eyebrow: 'Project II',
            name: ['Tonal', 'Interface'],
            subtitle: '// Mobile-first app concept with warm contrast',
            dotLabel: 'Tonal Interface',
            details: {
                focus: 'App concept',
                layout: 'Stage plus notes',
                tone: 'Warm luxury',
                role: 'UI/UX design',
            },
            notes: [
                {
                    text: 'A mobile ordering experience that blends warm tones and high-contrast imagery to create an inviting, premium feel.',
                    attr: 'Visual direction',
                },
                {
                    text: 'The navigation was designed to feel tactile and browsable, encouraging exploration over quick task completion.',
                    attr: 'Interaction design',
                },
                {
                    text: 'Every screen was prototyped at multiple breakpoints to ensure the warm aesthetic carries through on any device.',
                    attr: 'Responsive approach',
                },
            ],
        },
        {
            eyebrow: 'Project III',
            name: ['Brand', 'Atlas'],
            subtitle: '// Visual identity system and brand guidelines',
            dotLabel: 'Brand Atlas',
            details: {
                focus: 'Brand design',
                layout: 'Lookbook rail',
                tone: 'Graphic calm',
                role: 'Brand lead',
            },
            notes: [
                {
                    text: 'A complete identity system covering logo, type, color, and layout rules across digital and print touchpoints.',
                    attr: 'Scope',
                },
                {
                    text: 'The brand language uses generous whitespace and restrained color to let the content and imagery lead.',
                    attr: 'Design language',
                },
                {
                    text: 'Guidelines were structured as a living document so the team could extend the system without breaking consistency.',
                    attr: 'Deliverable',
                },
            ],
        },
        {
            eyebrow: 'Project IV',
            name: ['Motion', 'Ledger'],
            subtitle: '// Campaign site with cinematic art direction',
            dotLabel: 'Motion Ledger',
            details: {
                focus: 'Campaign build',
                layout: 'Filmstrip footer',
                tone: 'Dark cinematic',
                role: 'Art direction',
            },
            notes: [
                {
                    text: 'A campaign landing page that uses dramatic imagery and restrained type to create visual impact from the first scroll.',
                    attr: 'Concept',
                },
                {
                    text: 'The contrast between quiet typography and bold photography gives the page a cinematic, editorial quality.',
                    attr: 'Visual strategy',
                },
                {
                    text: 'Built with performance in mind — optimized assets and lazy loading keep the experience fast despite rich visuals.',
                    attr: 'Technical note',
                },
            ],
        },
    ];

    const slides = [...root.querySelectorAll('[data-editorial-slide]')];
    const thumbs = [...root.querySelectorAll('[data-editorial-thumb]')];
    const dotList = root.querySelector('#editorial-dot-list');
    const progressLine = root.querySelector('#editorial-progress-line');
    const counterNum = root.querySelector('#editorial-counter-num');
    const masterCount = root.querySelector('#editorial-master-count');
    const eyebrow = root.querySelector('#editorial-eyebrow');
    const headline = root.querySelector('#editorial-headline');
    const subtitle = root.querySelector('#editorial-subtitle');
    const notes = root.querySelector('#editorial-notes');
    const focus = root.querySelector('#editorial-focus');
    const layout = root.querySelector('#editorial-layout');
    const tone = root.querySelector('#editorial-tone');
    const role = root.querySelector('#editorial-use');
    const prevBtn = root.querySelector('#editorial-prev');
    const nextBtn = root.querySelector('#editorial-next');
    const zoneLeft = root.querySelector('#editorial-zone-left');
    const zoneRight = root.querySelector('#editorial-zone-right');
    const panelSymbol = root.querySelector('.editorial-panel-symbol');
    const fadeEls = [...root.querySelectorAll('.editorial-fade')];

    if (
        !slides.length ||
        !thumbs.length ||
        !dotList ||
        !progressLine ||
        !counterNum ||
        !masterCount ||
        !eyebrow ||
        !headline ||
        !subtitle ||
        !notes ||
        !focus ||
        !layout ||
        !tone ||
        !role
    ) {
        return;
    }

    const totalCount = String(data.length).padStart(2, '0');
    const duration = 5200;
    const prefersReducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let current = 0;
    let isAnimating = false;
    let autoTimer = null;
    let progressTimer = null;
    let progressValue = 0;

    dotList.innerHTML = '';
    data.forEach((item, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `editorial-dot-button${index === 0 ? ' is-active' : ''}`;
        button.setAttribute('aria-label', `Show ${item.dotLabel}`);
        button.innerHTML = `
            <span class="editorial-dot-track" aria-hidden="true"></span>
            <span class="editorial-dot-label">${item.dotLabel}</span>
        `;
        button.addEventListener('click', () => {
            goTo(index);
        });
        dotList.appendChild(button);
    });

    const dots = [...dotList.querySelectorAll('.editorial-dot-button')];

    function formatIndex(index) {
        return String(index + 1).padStart(2, '0');
    }

    function stopProgress() {
        if (progressTimer) {
            clearInterval(progressTimer);
            progressTimer = null;
        }
    }

    function stopAuto() {
        if (autoTimer) {
            clearInterval(autoTimer);
            autoTimer = null;
        }
        stopProgress();
    }

    function resetProgress() {
        stopProgress();
        progressValue = 0;
        progressLine.style.transition = 'none';
        progressLine.style.width = '0%';

        if (prefersReducedMotion) {
            return;
        }

        window.requestAnimationFrame(() => {
            progressLine.style.transition = 'width 0.1s linear';
            const step = 100 / (duration / 100);
            progressTimer = window.setInterval(() => {
                progressValue = Math.min(progressValue + step, 100);
                progressLine.style.width = `${progressValue}%`;
                if (progressValue >= 100) {
                    stopProgress();
                }
            }, 100);
        });
    }

    function startAuto() {
        stopAuto();
        resetProgress();

        if (prefersReducedMotion) {
            return;
        }

        autoTimer = window.setInterval(() => {
            goTo(current + 1, false);
        }, duration);
    }

    function updateActiveState() {
        slides.forEach((slide, index) => {
            slide.classList.toggle('is-active', index === current);
        });

        thumbs.forEach((thumb, index) => {
            thumb.classList.toggle('is-active', index === current);
        });

        dots.forEach((dot, index) => {
            dot.classList.toggle('is-active', index === current);
        });
    }

    function renderContent() {
        const item = data[current];
        const currentLabel = formatIndex(current);

        counterNum.textContent = currentLabel;
        masterCount.textContent = `${currentLabel} / ${totalCount}`;
        eyebrow.textContent = item.eyebrow;
        headline.innerHTML = `${item.name[0]}<em>${item.name[1]}</em>`;
        subtitle.textContent = item.subtitle;
        focus.textContent = item.details.focus;
        layout.textContent = item.details.layout;
        tone.textContent = item.details.tone;
        role.textContent = item.details.role;

        if (panelSymbol) {
            panelSymbol.textContent = currentLabel;
        }

        notes.innerHTML = item.notes
            .map(
                (note, index) => `
                    <article class="editorial-note">
                        <div class="editorial-note-number">0${index + 1}</div>
                        <div class="editorial-note-text">${note.text}</div>
                        <div class="editorial-note-attr">${note.attr}</div>
                    </article>
                `
            )
            .join('');
    }

    function goTo(index, restart = true) {
        const nextIndex = ((index % data.length) + data.length) % data.length;

        if (nextIndex === current || isAnimating) {
            if (restart) {
                startAuto();
            }
            return;
        }

        current = nextIndex;
        isAnimating = true;
        updateActiveState();
        fadeEls.forEach((el) => el.classList.add('is-out'));

        window.setTimeout(() => {
            renderContent();
            fadeEls.forEach((el) => el.classList.remove('is-out'));
            isAnimating = false;
        }, 220);

        if (restart) {
            startAuto();
        } else {
            resetProgress();
        }
    }

    thumbs.forEach((thumb, index) => {
        thumb.addEventListener('click', () => {
            goTo(index);
        });
    });

    prevBtn?.addEventListener('click', () => {
        goTo(current - 1);
    });

    nextBtn?.addEventListener('click', () => {
        goTo(current + 1);
    });

    zoneLeft?.addEventListener('click', () => {
        goTo(current - 1);
    });

    zoneRight?.addEventListener('click', () => {
        goTo(current + 1);
    });

    root.addEventListener('mouseenter', () => {
        stopAuto();
    });

    root.addEventListener('mouseleave', () => {
        startAuto();
    });

    root.addEventListener('focusin', () => {
        stopAuto();
    });

    root.addEventListener('focusout', () => {
        window.setTimeout(() => {
            if (!root.contains(document.activeElement)) {
                startAuto();
            }
        }, 0);
    });

    renderContent();
    updateActiveState();
    startAuto();
}

const tabs = document.querySelectorAll('[data-target]');
const tabContent = document.querySelectorAll('[data-content]');

tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
        const target = document.querySelector(tab.dataset.target);

        tabContent.forEach((content) => {
            content.classList.remove('skills-active');
        });

        if (target) {
            target.classList.add('skills-active');
        }

        tabs.forEach((header) => {
            header.classList.remove('skills-active');
        });

        tab.classList.add('skills-active');
    });
});

if (document.querySelector('.work-container') && typeof mixitup === 'function') {
    mixitup('.work-container', {
        selectors: {
            target: '.work-card',
        },
        animation: {
            duration: 300,
        },
    });
}

const linkWork = document.querySelectorAll('.work-item');

function activeWork() {
    linkWork.forEach((item) => item.classList.remove('active-work'));
    this.classList.add('active-work');
}

linkWork.forEach((item) => item.addEventListener('click', activeWork));

const portfolioPopup = document.querySelector('.portfolio-popup');
const portfolioPopupClose = document.querySelector('.portfolio-popup-close');

document.addEventListener('click', (event) => {
    const workButton = event.target.closest('.work-button');

    if (!workButton) {
        return;
    }

    const portfolioItem = workButton.closest('.work-card');
    if (!portfolioItem) {
        return;
    }

    togglePortfolioPopup();
    portfolioItemDetails(portfolioItem);
});

function togglePortfolioPopup() {
    if (portfolioPopup) {
        portfolioPopup.classList.toggle('open');
    }
}

if (portfolioPopupClose) {
    portfolioPopupClose.addEventListener('click', togglePortfolioPopup);
}

if (portfolioPopup) {
    portfolioPopup.addEventListener('click', (event) => {
        if (event.target === portfolioPopup) {
            togglePortfolioPopup();
        }
    });
}

function portfolioItemDetails(portfolioItem) {
    const popupImage = document.querySelector('.pp-thumbnail img');
    const popupSubtitle = document.querySelector('.portfolio-popup-subtitle span');
    const popupBody = document.querySelector('.portfolio-popup-body');
    const workImage = portfolioItem.querySelector('.work-img');
    const workTitle = portfolioItem.querySelector('.work-title');
    const details = portfolioItem.querySelector('.portfolio-item-details');

    if (popupImage && workImage) {
        popupImage.src = workImage.src;
        popupImage.alt = workImage.alt;
    }

    if (popupSubtitle && workTitle) {
        popupSubtitle.innerHTML = workTitle.innerHTML;
    }

    if (popupBody && details) {
        popupBody.innerHTML = details.innerHTML;
    }
}

const modalViews = document.querySelectorAll('.services-modal');
const modalBtns = document.querySelectorAll('.services-button');
const modalCloses = document.querySelectorAll('.services-modal-close');

function openModal(index) {
    if (modalViews[index]) {
        modalViews[index].classList.add('active-modal');
    }
}

modalBtns.forEach((modalBtn, index) => {
    modalBtn.addEventListener('click', () => {
        openModal(index);
    });
});

modalCloses.forEach((modalClose) => {
    modalClose.addEventListener('click', () => {
        modalViews.forEach((modalView) => {
            modalView.classList.remove('active-modal');
        });
    });
});

if (document.querySelector('.testimonials-container') && typeof Swiper !== 'undefined') {
    new Swiper('.testimonials-container', {
        spaceBetween: 24,
        loop: true,
        grabCursor: true,
        pagination: {
            el: '.swiper-pagination',
            clickable: true,
        },
        breakpoints: {
            576: {
                slidesPerView: 2,
            },
            768: {
                slidesPerView: 2,
                spaceBetween: 48,
            },
        },
    });
}

const inputs = document.querySelectorAll('.input');

function focusFunc() {
    const parent = this.parentNode;
    if (parent) {
        parent.classList.add('focus');
    }
}

function blurFunc() {
    const parent = this.parentNode;
    if (parent && this.value === '') {
        parent.classList.remove('focus');
    }
}

inputs.forEach((input) => {
    input.addEventListener('focus', focusFunc);
    input.addEventListener('blur', blurFunc);
});

const scrollHost = document.getElementById('site-scroll-content');
const sections = document.querySelectorAll('section[id]');

if (scrollHost) {
    scrollHost.addEventListener('scroll', navHighlighter, { passive: true });
} else {
    window.addEventListener('scroll', navHighlighter, { passive: true });
}

window.addEventListener('resize', navHighlighter);

function navHighlighter() {
    const scrollY = scrollHost ? scrollHost.scrollTop : window.pageYOffset;

    sections.forEach((current) => {
        const sectionHeight = current.offsetHeight;
        const sectionTop = current.offsetTop - 50;
        const sectionId = current.getAttribute('id');
        const navLink = document.querySelector(`.nav-menu a[href*="${sectionId}"]`);

        if (!navLink) {
            return;
        }

        if (scrollY > sectionTop && scrollY <= sectionTop + sectionHeight) {
            navLink.classList.add('active-link');
        } else {
            navLink.classList.remove('active-link');
        }
    });
}

navHighlighter();

const navMenu = document.getElementById('sidebar');
const navToggle = document.getElementById('nav-toggle');
const navClose = document.getElementById('nav-close');
const anchorLinks = document.querySelectorAll('a[href^="#"]');

if (navToggle) {
    navToggle.addEventListener('click', () => {
        if (navMenu) {
            navMenu.classList.add('show-sidebar');
        }
    });
}

if (navClose) {
    navClose.addEventListener('click', () => {
        if (navMenu) {
            navMenu.classList.remove('show-sidebar');
        }
    });
}

anchorLinks.forEach((link) => {
    link.addEventListener('click', () => {
        if (navMenu) {
            navMenu.classList.remove('show-sidebar');
        }
    });
});

anchorLinks.forEach((link) => {
    link.addEventListener('click', (event) => {
        const href = link.getAttribute('href');
        if (!href || href === '#') {
            return;
        }

        const target = document.querySelector(href);
        if (!target) {
            return;
        }

        event.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (window.history?.replaceState) {
            window.history.replaceState(null, '', href);
        }
    });
});
