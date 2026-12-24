export const layoutIntegrityRules = [
  {
    id: "ui-ux.clipped-text",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.clippedText ?? []).map((item, index) => ({
        id: "UIUX-008-" + (index + 1),
        title: item.control ? "Interactive control text is clipped" : "Visible text is clipped",
        description: (item.selector ?? "Element") + " clips its own content: " +
          (item.clippedHorizontally ? "horizontal overflow" : "") +
          (item.clippedHorizontally && item.clippedVertically ? " and " : "") +
          (item.clippedVertically ? "vertical overflow" : "") + ".",
        severity: item.control ? "high" : "medium",
        classification: item.textOverflow === "ellipsis" || Number.parseInt(item.lineClamp, 10) > 0
          ? "warning" : "failure",
        location: item.selector ?? null,
        evidence: {
          kind: "self-clipped-content",
          tagName: item.tagName,
          text: item.text,
          widthPx: item.widthPx,
          heightPx: item.heightPx,
          clientWidthPx: item.clientWidthPx,
          scrollWidthPx: item.scrollWidthPx,
          clientHeightPx: item.clientHeightPx,
          scrollHeightPx: item.scrollHeightPx,
          overflowX: item.overflowX,
          overflowY: item.overflowY,
          textOverflow: item.textOverflow,
          lineClamp: item.lineClamp
        },
        recommendation: item.control
          ? "Increase the control width or allow its label to wrap. Check padding, min-width, flex-shrink, white-space and overflow rules at this viewport."
          : "Review fixed heights, max-height, overflow, line clamping and responsive text wrapping. Do not hide important content unintentionally."
      }));
    }
  },
  {
    id: "ui-ux.broken-word-wrapping",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.wordWrapMetrics ?? []).map((item, index) => ({
        id: "UIUX-022-" + (index + 1),
        title: item.control
          ? "Interactive label is split inside a word"
          : "Visible text is split inside a word",
        description: item.selector + " splits the token \"" + String(item.text ?? "").slice(0, 60) +
          "\" across " + Number(item.lineCount || 0) + " rendered lines using " +
          "word-break: " + String(item.wordBreak ?? "unknown") + " and overflow-wrap: " +
          String(item.overflowWrap ?? "unknown") + ".",
        severity: item.control ? "high" : "medium",
        classification: item.control ? "failure" : "warning",
        location: item.selector ?? null,
        evidence: {
          kind: "broken-word-wrapping",
          token: item.text,
          tokenLength: item.tokenLength,
          lineCount: item.lineCount,
          fragmentCount: item.fragmentCount,
          wordBreak: item.wordBreak,
          overflowWrap: item.overflowWrap,
          hyphens: item.hyphens ?? "unknown",
          fontSizePx: item.fontSizePx,
          control: item.control === true
        },
        recommendation: "Restore normal word wrapping for ordinary labels. Avoid word-break: break-all and overflow-wrap: anywhere on general interface copy; reserve emergency wrapping for long URLs or identifiers, and give buttons enough width for their visible labels."
      }));
    }
  },
  {
    id: "ui-ux.narrow-interactive-labels",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.buttonLabelMetrics ?? []).map((item, index) => {
        const fontSize = Number(item.fontSizePx || 0);
        const contentWidth = Number(item.contentWidthPx || 0);
        const severe = Number(item.lineCount || 0) >= 4 ||
          (fontSize > 0 && contentWidth <= fontSize * 1.5) ||
          Number(item.horizontalExcessPx || 0) > 12;
        return {
          id: "UIUX-023-" + (index + 1),
          title: "Button label is compressed into an unusually narrow area",
          description: item.selector + " renders a " + Number(item.textLength || 0) +
            "-character label in " + contentWidth + "px of content width across " +
            Number(item.lineCount || 0) + " line(s).",
          severity: severe ? "high" : "medium",
          classification: severe ? "failure" : "warning",
          location: item.selector ?? null,
          evidence: {
            kind: "narrow-interactive-label",
            text: item.text,
            textLength: item.textLength,
            buttonWidthPx: item.widthPx,
            buttonHeightPx: item.heightPx,
            contentWidthPx: item.contentWidthPx,
            fontSizePx: item.fontSizePx,
            lineCount: item.lineCount,
            horizontalExcessPx: item.horizontalExcessPx,
            splitWordCount: item.splitWordCount,
            widthTooNarrow: item.widthTooNarrow,
            wrappingTooDeep: item.wrappingTooDeep,
            clippedLabel: item.clippedLabel
          },
          recommendation: "Increase the button's available width or allow a deliberate two-line layout with adequate height and padding. Check min-width, flex-shrink, grid column sizing, horizontal padding and white-space; do not shrink visible text into vertical letters."
        };
      });
    }
  },
  {
    id: "ui-ux.minimum-interactive-target-size",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.interactiveTargetMetrics ?? []).map((item, index) => {
        const width = Number(item.widthPx || 0);
        const height = Number(item.heightPx || 0);
        const minimum = Number(item.minimumTargetPx || 40);
        const smallestDimension = Math.min(width, height);
        const severe = smallestDimension < Math.max(24, minimum - 8);
        return {
          id: "UIUX-028-" + (index + 1),
          title: "Interactive button target is too small",
          description: item.selector + " measures " + width + "×" + height +
            "px; its " + (item.iconOnly ? "icon-only" : "labeled") +
            " target should be at least " + minimum + "×" + minimum + "px at this viewport.",
          severity: severe ? "high" : "medium",
          classification: severe ? "failure" : "warning",
          location: item.selector,
          evidence: {
            kind: "undersized-interactive-target",
            text: item.text,
            textLength: item.textLength,
            iconOnly: item.iconOnly,
            widthPx: width,
            heightPx: height,
            minimumTargetPx: minimum,
            viewportWidthPx: item.viewportWidthPx,
            viewportHeightPx: item.viewportHeightPx,
            position: item.position
          },
          recommendation: "Increase the button's rendered hit area using min-width, min-height and adequate padding. Preserve compact visual styling with an invisible hit-area wrapper only when it does not overlap adjacent controls; verify pointer and keyboard access."
        };
      });
    }
  },
  {
    id: "ui-ux.sidebar-viewport-containment",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.sidebarViewportMetrics ?? []).flatMap((item, index) => {
        const outsideEdges = Array.isArray(item.outsideViewportEdges) ? item.outsideViewportEdges : [];
        const contentOverflow = item.contentOverflowsWithoutInternalScroll === true;
        if (outsideEdges.length === 0 && !contentOverflow) return [];
        const reasons = [];
        if (outsideEdges.length) reasons.push("extends beyond the " + outsideEdges.join(" and ") + " viewport edge");
        if (contentOverflow) reasons.push("has vertically overflowing content without an internal scroll area");
        return [{
          id: "UIUX-029-" + (index + 1),
          title: "Fixed or sticky sidebar is not contained within the viewport",
          description: item.selector + " " + reasons.join("; ") + " at " +
            Number(item.viewportWidthPx || 0) + "×" + Number(item.viewportHeightPx || 0) +
            "px (" + Number(item.topPx || 0) + "px top, " + Number(item.bottomPx || 0) + "px bottom).",
          severity: "high",
          classification: "failure",
          location: item.selector,
          evidence: {
            kind: "sidebar-viewport-containment",
            tagName: item.tagName,
            position: item.position,
            topPx: item.topPx,
            bottomPx: item.bottomPx,
            leftPx: item.leftPx,
            rightPx: item.rightPx,
            widthPx: item.widthPx,
            heightPx: item.heightPx,
            viewportWidthPx: item.viewportWidthPx,
            viewportHeightPx: item.viewportHeightPx,
            scrollY: item.scrollY,
            scrollPosition: item.scrollPosition,
            scrollHeightPx: item.scrollHeightPx,
            clientHeightPx: item.clientHeightPx,
            overflowY: item.overflowY,
            maxHeight: item.maxHeight,
            internalScrollAvailable: item.internalScrollAvailable,
            scrollableDescendantCount: item.scrollableDescendantCount,
            contentOverflowsWithoutInternalScroll: contentOverflow,
            outsideViewportEdges: outsideEdges,
            navigationItemCount: item.navigationItemCount
          },
          recommendation: "Keep the sidebar frame inside the visible viewport. Constrain its height with max-height: 100dvh (or the available viewport height), set an intentional top/bottom inset, and provide overflow-y: auto on the navigation content so long menus scroll internally instead of extending past the window. Re-test at the top, middle and bottom of the document."
        }];
      });
    }
  },
  {
    id: "ui-ux.ancestor-clipping",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.clippedByAncestor ?? []).map((item, index) => ({
        id: "UIUX-009-" + (index + 1),
        title: item.control ? "Interactive element is cut off by its container" : "Element is cut off by its container",
        description: item.selector + " extends beyond " + item.ancestorSelector +
          " and is clipped on the " + item.clippedEdges.join(", ") + " edge(s).",
        severity: item.control ? "high" : "medium",
        classification: "failure",
        location: item.selector,
        evidence: {
          kind: "ancestor-clipping",
          ancestorSelector: item.ancestorSelector,
          tagName: item.tagName,
          text: item.text,
          clippedEdges: item.clippedEdges,
          elementRect: item.elementRect,
          ancestorRect: item.ancestorRect,
          ancestorOverflowX: item.ancestorOverflowX,
          ancestorOverflowY: item.ancestorOverflowY
        },
        recommendation: "Check the parent container's width/height, overflow, grid/flex constraints and responsive breakpoint. Ensure controls and important text remain fully visible."
      }));
    }
  },
  {
    id: "ui-ux.localization-opposite-language",
    specialist: "ui-ux",
    evaluate(context) {
      const audit = context.localizationAudit;
      if (!audit || audit.status !== "checked") return [];
      return (audit.findings ?? []).map((item, index) => ({
        id: "UIUX-010-" + (index + 1),
        title: "UI text appears to be in the wrong language",
        description: item.selector + " contains text detected as " +
          item.detectedLanguage.toUpperCase() + " while the requested interface language is " +
          item.expectedLanguage.toUpperCase() + ". Matched phrase: \"" + item.marker + "\".",
        severity: item.control ? "high" : "medium",
        classification: "warning",
        location: item.selector,
        evidence: {
          kind: "localization",
          expectedLanguage: item.expectedLanguage,
          detectedLanguage: item.detectedLanguage,
          marker: item.marker,
          text: item.text,
          attribute: item.attribute,
          languageSource: audit.languageSource,
          preservedTerms: audit.preservedTerms
        },
        recommendation: "Translate the user-facing text naturally for the selected language, or add a deliberate technical loanword to the project's preserveTerms glossary. Avoid literal translations that sound unnatural."
      }));
    }
  }
  ,
  {
    id: "ui-ux.localization-direction",
    specialist: "ui-ux",
    evaluate(context) {
      const audit = context.localizationAudit?.directionAudit;
      if (!audit || audit.status !== "review-required") return [];
      return [{
        id: "UIUX-013",
        title: "Document text direction does not match the selected language",
        description: "The selected language expects " + audit.expected.toUpperCase() +
          " text direction, but the document computes to " + audit.computed.toUpperCase() + ".",
        severity: "high",
        classification: "failure",
        location: "html",
        evidence: {
          kind: "localization-direction",
          expectedDirection: audit.expected,
          computedDirection: audit.computed,
          declaredDirection: audit.declared
        },
        recommendation: "Set lang=ar and dir=rtl on the html element for Arabic, then review text alignment, reading order, navigation and mixed-direction numbers/URLs."
      }];
    }
  },
  {
    id: "ui-ux.constrained-primary-container",
    specialist: "ui-ux",
    evaluate(context) {
      const viewportWidth = Number(context.viewport?.width ?? 0);
      if (viewportWidth < 1280) return [];
      const ratioLimit = Number(context.thresholds?.narrowContainerRatio ?? 0.72);
      const widthLimit = Number(context.thresholds?.narrowContainerMaxWidthPx ?? 960);
      return (context.layoutIntegrity?.containerMetrics ?? [])
        .filter((item) => {
          const semantic = item.tagName === "main" ||
            /page-content|content-wrapper|content-area|catalog-grid|dashboard-content/i.test(
              String(item.className ?? "") + " " + String(item.selector ?? "")
            );
          const maxWidth = Number.parseFloat(item.maxWidth);
          return semantic && Number(item.parentContentWidthPx) >= 1200 &&
            Number(item.widthPx) <= widthLimit &&
            Number(item.widthToParentRatio) > 0 &&
            Number(item.widthToParentRatio) <= ratioLimit &&
            Number.isFinite(maxWidth) && maxWidth <= widthLimit;
        })
        .map((item, index) => ({
          id: "UIUX-012-" + (index + 1),
          title: "Primary content container may be unnecessarily constrained",
          description: item.selector + " uses " + Number(item.widthPx) +
            "px inside a " + Number(item.parentContentWidthPx) +
            "px parent at a " + viewportWidth + "px viewport.",
          severity: "low",
          classification: "warning",
          location: item.selector,
          evidence: {
            widthPx: item.widthPx,
            parentContentWidthPx: item.parentContentWidthPx,
            widthToParentRatio: item.widthToParentRatio,
            maxWidth: item.maxWidth,
            viewportWidthPx: viewportWidth,
            className: item.className
          },
          recommendation: "Review the max-width and width rules at this desktop breakpoint. Compare equivalent sections across pages and remove accidental fixed limits, while preserving intentional readable content widths."
        }));
    }
  },
  {
    id: "ui-ux.missing-document-language",
    specialist: "ui-ux",
    evaluate(context) {
      const audit = context.localizationAudit;
      if (!audit || audit.status !== "skipped" || audit.languageSource !== "undetermined") return [];
      return [{
        id: "UIUX-011",
        title: "Document language is not declared",
        description: "JB Expert QA could not determine whether the page is Spanish or English, so the localization completeness check was skipped.",
        severity: "low",
        classification: "inconclusive",
        location: "html",
        evidence: { localizationStatus: audit.status, languageSource: audit.languageSource },
        recommendation: "Set the correct lang attribute on the html element (for example, lang=\"es\" or lang=\"en\") or pass --language=es|en when auditing a specific localized version."
      }];
    }
  },
  {
    id: "ui-ux.minimum-readable-typography",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.typographyMetrics ?? [])
        .filter((item) => Number(item.effectiveFontSizePx ?? item.fontSizePx) > 0 &&
          Number(item.minimumFontSizePx) > 0 &&
          Number(item.effectiveFontSizePx ?? item.fontSizePx) < Number(item.minimumFontSizePx))
        .map((item, index) => {
          const actual = Number(item.effectiveFontSizePx ?? item.fontSizePx);
          const declared = Number(item.fontSizePx);
          const minimum = Number(item.minimumFontSizePx);
          const deficit = Number((minimum - actual).toFixed(2));
          const severe = actual <= 11 || (item.category === "heading" && actual < minimum * 0.75);
          return {
            id: "UIUX-014-" + (index + 1),
            title: "Visible interface text is below its readable size threshold",
            description: item.selector + " renders " + actual + "px " + item.category +
              " text; this viewport requires at least " + minimum + "px.",
            severity: severe ? "high" : "medium",
            classification: "warning",
            location: item.selector,
            evidence: {
              kind: "responsive-typography",
              category: item.category,
              tagName: item.tagName,
              fontSizePx: declared,
              effectiveFontSizePx: actual,
              visualScale: item.visualScale ?? null,
              viewportWidthPx: item.viewportWidthPx ?? context.viewport?.width ?? null,
              minimumFontSizePx: minimum,
              deficitPx: deficit,
              lineHeightPx: item.lineHeightPx ?? null,
              fontWeight: item.fontWeight ?? null,
              viewport: context.viewport ?? null,
              text: item.text ?? ""
            },
            recommendation: "Increase the effective rendered font size at this viewport or remove unintended CSS zoom/transform scaling. Responsive guidance is 14px body/13px controls on narrow phones, 15px/14px on tablets, and 16px/14px on wider desktop viewports; compact secondary labels use a lower advisory threshold. Re-check wrapping and overflow after the change."
          };
        });
    }
  },
  {
    id: "ui-ux.layout-pair-balance",
    specialist: "ui-ux",
    evaluate(context) {
      const viewportWidth = Number(context.viewport?.width ?? 0);
      return (context.layoutIntegrity?.layoutPairs ?? [])
        .flatMap((pair, index) => {
          const expected = viewportWidth > 650
            ? pair.expectedDesktopDirection
            : pair.expectedMobileDirection;
          const issues = [];
          if (!pair.mediaVisible || !pair.copyVisible || pair.actualDirection !== expected) {
            issues.push({
              reason: "direction",
              message: "Expected " + expected + " composition but measured " + pair.actualDirection + "."
            });
          }
          const ratio = Number(pair.mediaCopyWidthRatio);
          if (expected === "columns" && Number.isFinite(ratio) && (ratio < 0.55 || ratio > 1.85)) {
            issues.push({
              reason: "column-balance",
              message: "Media/copy column width ratio is " + ratio + "; expected a balanced range from 0.55 to 1.85."
            });
          }
          if (expected === "stack" && Number.isFinite(ratio) && (ratio < 0.78 || ratio > 1.22)) {
            issues.push({
              reason: "stack-width",
              message: "Stacked media and copy widths differ by more than 22% (ratio " + ratio + ")."
            });
          }
          const columnGapPx = Number(pair.mediaCopyGapPx);
          const columnGapLimitPx = Math.max(48, Number(pair.rootWidthPx || 0) * 0.1);
          if (expected === "columns" && Number.isFinite(columnGapPx) && columnGapPx > columnGapLimitPx) {
            issues.push({
              reason: "column-gap",
              message: "Media/copy columns are separated by " + columnGapPx +
                "px; the advisory limit for this container is " + Math.round(columnGapLimitPx) + "px."
            });
          }
          const topDelta = Number(pair.topDeltaPx);
          const alignmentLimit = Math.max(24, Number(pair.rootHeightPx || 0) * 0.08);
          if (expected === "columns" && Number.isFinite(topDelta) && topDelta > alignmentLimit) {
            issues.push({
              reason: "vertical-alignment",
              message: "The media and copy columns start " + topDelta + "px apart vertically."
            });
          }
          return issues.map((issue, issueIndex) => ({
            id: "UIUX-015-" + (index + 1) + "-" + (issueIndex + 1),
            title: "Primary visual composition is not balanced",
            description: pair.selector + ": " + issue.message,
            severity: issue.reason === "direction" ||
              (issue.reason === "column-balance" && Number(pair.mediaCopyWidthRatio) < 0.4)
              ? "critical" : "medium",
            classification: issue.reason === "direction" ? "failure" : "warning",
            location: pair.selector,
            evidence: {
              kind: "responsive-layout-pair",
              reason: issue.reason,
              expectedDirection: expected,
              actualDirection: pair.actualDirection,
              viewportWidth,
              mediaSelector: pair.mediaSelector,
              copySelector: pair.copySelector,
              rootWidthPx: pair.rootWidthPx,
              rootHeightPx: pair.rootHeightPx,
              mediaWidthPx: pair.mediaWidthPx,
              copyWidthPx: pair.copyWidthPx,
              mediaCopyWidthRatio: pair.mediaCopyWidthRatio,
              mediaCopyGapPx: pair.mediaCopyGapPx ?? null,
              columnGapLimitPx: expected === "columns" ? Math.round(columnGapLimitPx) : null,
              topDeltaPx: pair.topDeltaPx,
              alignmentLimitPx: alignmentLimit
            },
            recommendation: "Correct the responsive grid/flex arrangement, media-to-copy proportion and shared alignment. Preserve the intended desktop columns and mobile stack; do not accept overflow or overlapping content as a responsive layout."
          }));
        });
    }
  },
  {
    id: "ui-ux.inferred-media-copy-integrity",
    specialist: "ui-ux",
    evaluate(context) {
      const viewportWidth = Number(context.viewport?.width ?? 0);
      return (context.layoutIntegrity?.inferredLayoutPairs ?? [])
        .flatMap((pair, index) => {
          const issues = [];
          const overlapRatio = Number(pair.overlapRatio);
          if (pair.actualDirection === "overlap" && Number.isFinite(overlapRatio) &&
              overlapRatio >= 0.12 && pair.mediaPosition !== "absolute" &&
              pair.copyPosition !== "absolute") {
            issues.push({
              reason: "media-copy-overlap",
              message: "The inferred media and text regions overlap by " +
                Math.round(overlapRatio * 100) + "% of the smaller region."
            });
          }
          if (pair.narrowCopyLikely === true && viewportWidth <= 650) {
            issues.push({
              reason: "mobile-copy-column-too-narrow",
              message: "A text region containing " + Number(pair.copyTextLength || 0) +
                " characters is only " + Number(pair.copyWidthPx || 0) +
                "px wide beside its media region on a narrow viewport."
            });
          }
          return issues.map((issue, issueIndex) => ({
            id: "UIUX-017-" + (index + 1) + "-" + (issueIndex + 1),
            title: issue.reason === "media-copy-overlap"
              ? "Inferred media and text regions overlap"
              : "Inferred mobile text column is unusually narrow",
            description: pair.selector + ": " + issue.message,
            severity: issue.reason === "media-copy-overlap" ? "medium" : "low",
            classification: "warning",
            location: pair.selector,
            evidence: {
              kind: "inferred-media-copy-layout",
              reason: issue.reason,
              inferenceMode: pair.inferenceMode,
              confidence: pair.confidence,
              actualDirection: pair.actualDirection,
              viewportWidth,
              rootWidthPx: pair.rootWidthPx,
              rootHeightPx: pair.rootHeightPx,
              mediaWidthPx: pair.mediaWidthPx,
              copyWidthPx: pair.copyWidthPx,
              mediaCopyWidthRatio: pair.mediaCopyWidthRatio,
              overlapRatio: pair.overlapRatio,
              copyTextLength: pair.copyTextLength,
              mediaSelector: pair.mediaSelector,
              copySelector: pair.copySelector
            },
            recommendation: issue.reason === "media-copy-overlap"
              ? "Inspect the section at this viewport and separate the media and copy regions unless the overlap is an intentional, reviewed overlay. This is an inferred warning, not an automatic failure."
              : "Give the text region enough width to wrap naturally or switch the composition to a stacked layout at this breakpoint. Review the rendered result before changing the design."
          }));
        });
    }
  },
  {
    id: "ui-ux.carousel-single-active-slide",
    specialist: "ui-ux",
    evaluate(context) {
      return (context.layoutIntegrity?.carouselMetrics ?? [])
        .filter((carousel) => carousel.slidesDeclared > 0 &&
          (carousel.activeCount !== carousel.expectedActiveCount ||
           carousel.hiddenButVisibleCount > 0 ||
           carousel.visibleButNotCurrentCount > 0))
        .map((carousel, index) => {
          const expectedCountDeclared = carousel.expectedActiveCountDeclared === true;
          const countMismatch = carousel.activeCount !== carousel.expectedActiveCount;
          const stateViolation = carousel.hiddenButVisibleCount > 0 ||
            carousel.visibleButNotCurrentCount > 0;
          const noActiveSlides = carousel.activeCount === 0;
          const confirmedFailure = stateViolation || noActiveSlides ||
            (expectedCountDeclared && countMismatch);
          const classification = confirmedFailure ? "failure" : "warning";
          const severity = stateViolation || noActiveSlides
            ? "critical"
            : confirmedFailure ? "high" : "medium";
          const description = !expectedCountDeclared && countMismatch && !noActiveSlides
            ? carousel.selector + " has " + carousel.activeCount +
              " visible slides and no explicit active-slide count. Multi-slide layouts can be intentional; declare data-qa-carousel-active-count when a specific count is required."
            : carousel.selector + " expects " + carousel.expectedActiveCount +
              (expectedCountDeclared ? " explicitly declared" : " by the default single-slide assumption") +
              " active slide(s), but " + carousel.activeCount + " are visible in layout; " +
              carousel.hiddenButVisibleCount + " hidden and " + carousel.visibleButNotCurrentCount +
              " aria-hidden/inert slide(s) remain visible.";
          return {
            id: "UIUX-016-" + (index + 1),
            title: confirmedFailure
              ? "Carousel violates its active-slide visibility contract"
              : "Carousel has multiple visible slides without an explicit active-slide count",
            description,
            severity,
            classification,
            location: carousel.selector,
            evidence: {
              kind: "carousel-active-slide-contract",
              slidesDeclared: carousel.slidesDeclared,
              expectedActiveCount: carousel.expectedActiveCount,
              expectedActiveCountDeclared: expectedCountDeclared,
              activeCount: carousel.activeCount,
              countMismatch,
              hiddenButVisibleCount: carousel.hiddenButVisibleCount,
              visibleButNotCurrentCount: carousel.visibleButNotCurrentCount,
              states: carousel.states
            },
            recommendation: "Declare data-qa-carousel-active-count when the carousel has a specific expected number of simultaneously active slides. Regardless of that count, slides marked hidden, aria-hidden, or inert must not remain visibly exposed or hit-testable."
          };
        });
    }
  }
,
  {
    id: "ui-ux.viewport-horizontal-overflow",
    specialist: "ui-ux",
    evaluate(context) {
      const overflow = context.layoutIntegrity?.viewportOverflow;
      if (!overflow || overflow.hasHorizontalOverflow !== true) return [];
      const excess = Number(overflow.horizontalOverflowPx || 0);
      const offenders = Array.isArray(overflow.offenders) ? overflow.offenders.slice(0, 8) : [];
      const locations = offenders.map((item) => item.selector).filter(Boolean);
      return [{
        id: "UIUX-021",
        title: "Page has horizontal overflow at this viewport",
        description: "The document is " + excess + "px wider than the viewport (" +
          Number(overflow.documentScrollWidthPx || 0) + "px document width vs " +
          Number(overflow.viewportWidthPx || context.viewport?.width || 0) +
          "px viewport width). This can force unintended horizontal page scrolling.",
        severity: excess >= 32 ? "high" : "medium",
        classification: "warning",
        location: locations.length ? locations.join(", ") : "document",
        evidence: {
          kind: "document-horizontal-overflow",
          viewportWidthPx: Number(overflow.viewportWidthPx || 0),
          documentScrollWidthPx: Number(overflow.documentScrollWidthPx || 0),
          bodyScrollWidthPx: Number(overflow.bodyScrollWidthPx || 0),
          horizontalOverflowPx: excess,
          offenders,
          offenderCount: Number(overflow.offenderCount || offenders.length),
          scanTruncated: overflow.scanTruncated === true
        },
        recommendation: "Inspect the listed elements at this viewport. Check fixed widths, min-width, flex/grid children without min-width: 0, oversized images, transforms and positioned elements. Keep intentional horizontal carousels or chip rails inside a bounded overflow-x: auto container; do not hide page overflow as a substitute for fixing the source."
      }];
    }
  },
  {
    id: "ui-ux.media-resource-integrity",
    specialist: "ui-ux",
    evaluate(context) {
      const readiness = context.visualReadiness;
      if (!readiness || !Array.isArray(readiness.images)) return [];
      const findings = [];
      readiness.images.forEach((image, index) => {
        const selector = image.selector || "Visible image " + (index + 1);
        if (image.status === "broken" && image.sourcePresent === true) {
          const area = Number(image.renderedWidth || 0) * Number(image.renderedHeight || 0);
          findings.push({
            id: "UIUX-018-" + (index + 1),
            title: "Visible image resource failed to load",
            description: selector + " has a source but the browser reports no decoded image dimensions.",
            severity: area >= 4096 ? "high" : "medium",
            classification: "failure",
            location: selector,
            evidence: {
              kind: "broken-visible-image",
              naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
              renderedWidth: image.renderedWidth, renderedHeight: image.renderedHeight,
              loading: image.loading
            },
            recommendation: "Verify the image path, response status, MIME type, access permissions and build output. Confirm that the visible image loads at this viewport."
          });
        }
        if (image.status === "loaded" && image.distorted === true) {
          findings.push({
            id: "UIUX-019-" + (index + 1),
            title: "Visible image may be stretched",
            description: selector + " is rendered at an aspect ratio " + image.aspectRatioScale +
              " times different from its intrinsic ratio while object-fit is fill.",
            severity: "medium", classification: "warning", location: selector,
            evidence: {
              kind: "image-aspect-ratio-distortion",
              naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
              renderedWidth: image.renderedWidth, renderedHeight: image.renderedHeight,
              aspectRatioScale: image.aspectRatioScale, objectFit: image.objectFit
            },
            recommendation: "Check the intended image treatment. Prefer an explicit aspect-ratio container with object-fit: cover or contain when cropping or letterboxing is intended; retain stretching only when it is deliberate."
          });
        }
      });
      if (readiness.status !== "ready" || readiness.fontsReady !== true ||
          Number(readiness.pendingImages || 0) > 0 || readiness.truncated === true) {
        findings.push({
          id: "UIUX-020",
          title: "Visual asset readiness is incomplete",
          description: "The browser could not confirm that all measured visible images and web fonts settled before layout inspection.",
          severity: "medium", classification: "inconclusive", location: null,
          evidence: {
            kind: "visual-readiness-incomplete",
            timedOut: readiness.timedOut === true,
            fontsReady: readiness.fontsReady === true,
            visibleImages: Number(readiness.visibleImages || 0),
            measuredImages: Number(readiness.measuredImages || 0),
            pendingImages: Number(readiness.pendingImages || 0),
            truncated: readiness.truncated === true
          },
          recommendation: "Check slow or blocked image/font resources and repeat the audit after the page reaches a stable visual state. An incomplete asset wait is not evidence that the page passed."
        });
      }
      return findings;
    }
  }

];