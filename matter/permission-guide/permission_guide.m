// The floating permission guide beside System Settings.
//
// Taken from Lilt (native/permission_guide.m), itself adapted from Hex. MIT License,
// Copyright (c) 2026 Christopher Langton; see matter/NOTICE.
// The look, the tile's flight and the way it follows System Settings are Lilt's, unchanged.
// Matter's own: its permissions and translated words, a queue of several permissions, hiding while
// System Settings is not in front, a fade where there is no flight, a click on the tile that shows
// the app in Finder, and VoiceOver and keyboard support.
//
// Electron's main process loads this as a library (apps/desktop/src/permissions/MacPermissionGuide.ts),
// so the bundle, its icon and the permission answers are the app's own. Every call is on the main thread.

#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreImage/CoreImage.h>
#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>

/// The numbers MacPermissionGuide.ts passes.
typedef NS_ENUM(NSInteger, MatterPermission) {
    MatterPermissionAccessibility = 1,
    MatterPermissionMicrophone = 2,
    MatterPermissionScreenRecording = 3,
    MatterPermissionFullDiskAccess = 4,
    MatterPermissionInputMonitoring = 5,
};

static NSPanel *guidePanel;
static NSTimer *guideTimer;
static BOOL sawSettingsWindow;
/// 0 while no guide is up.
static MatterPermission activePermission;
/// The permissions still to walk through after this one.
static NSMutableArray<NSNumber *> *guideQueue;
/// The words, translated by the app.
static NSDictionary *guideWords;
/// The pane the guide points at, opened again when Settings is closed under
/// it, at most `guideReopenLimit` times before the guide gives up.
static NSURL *guideSettingsURL;
static NSUInteger guideReopens;
static const NSUInteger guideReopenLimit = 2;
static NSView *guideTile;

/// The tile flies on its own from the click in Matter's window to its place in
/// the guide, so the eye can follow it to System Settings.
static NSPanel *flightPanel;
static CALayer *flightLayer;
static NSTimer *flightTimer;
static NSPoint flightOrigin;
static CFTimeInterval flightShownAt;
static CFTimeInterval flightStartedAt;
static const CGFloat flightPadding = 40;
static const CFTimeInterval flightLift = 0.18;
static const CFTimeInterval flightDuration = 0.62;
/// Settings that has not opened by then gets no flight.
static const CFTimeInterval flightPatience = 4;

/// Takes the keyboard when Full Keyboard Access or VoiceOver moves to it, never on its own.
@interface MatterGuidePanel : NSPanel
@end

@interface MatterGuideContentView : NSView
@end

@interface MatterGuideDragView : NSView <NSDraggingSource>
@property(nonatomic, strong) NSURL *bundleURL;
@property(nonatomic, strong) NSImage *appIcon;
@property(nonatomic, copy) NSString *appName;
@property(nonatomic, strong) NSEvent *mouseDownEvent;
@end

/// The name System Settings lists the app under.
static NSString *appListName(NSURL *bundleURL) {
    NSString *name = [[NSFileManager defaultManager] displayNameAtPath:bundleURL.path];
    if ([name.pathExtension.lowercaseString isEqualToString:@"app"]) {
        name = name.stringByDeletingPathExtension;
    }
    return name.length > 0 ? name : @"Matter";
}

static NSString *words(NSString *key) {
    id value = guideWords[key];
    return [value isKindOfClass:NSString.class] ? value : @"";
}

static NSString *fill(NSString *text, NSString *placeholder, NSString *value) {
    return [text stringByReplacingOccurrencesOfString:placeholder withString:value];
}

static BOOL isDark(NSAppearance *appearance) {
    NSAppearanceName match = [appearance bestMatchFromAppearancesWithNames:@[
        NSAppearanceNameAqua,
        NSAppearanceNameDarkAqua,
    ]];
    return [match isEqualToString:NSAppearanceNameDarkAqua];
}

/// The Mac's own appearance: the guide sits on System Settings, whatever theme Matter is in.
static NSAppearance *systemAppearance(void) {
    NSString *style = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleInterfaceStyle"];
    BOOL dark = style != nil && [style caseInsensitiveCompare:@"Dark"] == NSOrderedSame;
    return [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
}

/// The app's tile as System Settings will list it: icon and name.
static void drawTile(NSRect bounds, NSImage *icon, NSString *name, BOOL dark) {
    NSBezierPath *background = [NSBezierPath bezierPathWithRoundedRect:bounds
                                                               xRadius:8
                                                               yRadius:8];
    [[NSColor colorWithWhite:(dark ? 0.18 : 0.89) alpha:1] setFill];
    [background fill];
    [[NSColor colorWithWhite:(dark ? 1 : 0) alpha:0.10] setStroke];
    background.lineWidth = 1;
    [background stroke];

    [icon drawInRect:NSMakeRect(10, 6, 32, 32)];
    NSDictionary *attributes = @{
        NSFontAttributeName: [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: [NSColor colorWithWhite:(dark ? 0.94 : 0.12) alpha:1],
    };
    [name drawAtPoint:NSMakePoint(52, 14) withAttributes:attributes];
}

@implementation MatterGuideContentView

- (BOOL)wantsUpdateLayer {
    return YES;
}

- (void)updateLayer {
    self.layer.backgroundColor = NSColor.controlBackgroundColor.CGColor;
    self.layer.cornerRadius = 20;
    self.layer.borderWidth = 1;
    self.layer.borderColor = [NSColor colorWithWhite:0 alpha:0.10].CGColor;
}

@end

@implementation MatterGuideDragView

- (instancetype)initWithFrame:(NSRect)frame bundleURL:(NSURL *)bundleURL {
    self = [super initWithFrame:frame];
    if (self) {
        _bundleURL = bundleURL;
        _appIcon = [[NSWorkspace sharedWorkspace] iconForFile:bundleURL.path];
        _appIcon.size = NSMakeSize(32, 32);
        _appName = appListName(bundleURL);
    }
    return self;
}

- (void)showInFinder {
    [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[ self.bundleURL ]];
}

- (BOOL)isAccessibilityElement {
    return YES;
}

- (NSAccessibilityRole)accessibilityRole {
    return NSAccessibilityButtonRole;
}

- (NSString *)accessibilityLabel {
    return fill(words(@"tile"), @"{app}", self.appName);
}

- (BOOL)accessibilityPerformPress {
    [self showInFinder];
    return YES;
}

- (BOOL)acceptsFirstResponder {
    return YES;
}

/// A click must not take the keyboard from System Settings.
- (BOOL)needsPanelToBecomeKey {
    return NO;
}

- (BOOL)canBecomeKeyView {
    return YES;
}

- (void)drawFocusRingMask {
    [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:8 yRadius:8] fill];
}

- (NSRect)focusRingMaskBounds {
    return self.bounds;
}

- (void)keyDown:(NSEvent *)event {
    NSString *key = event.charactersIgnoringModifiers;
    if ([key isEqualToString:@" "] || [key isEqualToString:@"\r"]) {
        [self showInFinder];
    } else {
        [super keyDown:event];
    }
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}

- (void)resetCursorRects {
    [self addCursorRect:self.bounds cursor:NSCursor.openHandCursor];
}

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];
    drawTile(self.bounds, self.appIcon, self.appName, isDark(self.effectiveAppearance));
}

- (void)mouseDown:(NSEvent *)event {
    self.mouseDownEvent = event;
}

- (void)mouseUp:(NSEvent *)event {
    if (self.mouseDownEvent != nil) {
        self.mouseDownEvent = nil;
        [self showInFinder];
    }
}

- (void)mouseDragged:(NSEvent *)event {
    if (self.mouseDownEvent == nil) {
        return;
    }
    CGFloat dx = event.locationInWindow.x - self.mouseDownEvent.locationInWindow.x;
    CGFloat dy = event.locationInWindow.y - self.mouseDownEvent.locationInWindow.y;
    if (hypot(dx, dy) < 3) {
        return;
    }

    NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:self.bundleURL];
    NSBitmapImageRep *representation = [self bitmapImageRepForCachingDisplayInRect:self.bounds];
    [self cacheDisplayInRect:self.bounds toBitmapImageRep:representation];
    NSImage *snapshot = [[NSImage alloc] initWithSize:self.bounds.size];
    [snapshot addRepresentation:representation];
    [item setDraggingFrame:self.bounds contents:snapshot];

    NSDraggingSession *session = [self beginDraggingSessionWithItems:@[ item ]
                                                               event:self.mouseDownEvent
                                                              source:self];
    session.animatesToStartingPositionsOnCancelOrFail = YES;
    session.draggingFormation = NSDraggingFormationNone;
    self.mouseDownEvent = nil;
}

- (NSDragOperation)draggingSession:(NSDraggingSession *)session
        sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return NSDragOperationCopy;
}

@end

static NSString *const settingsBundleID = @"com.apple.systempreferences";

static BOOL isSettings(NSRunningApplication *app) {
    return [app.bundleIdentifier isEqualToString:settingsBundleID];
}

static CGRect currentSettingsFrame(void) {
    CFArrayRef windowInfo = CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID
    );
    NSArray *windows = CFBridgingRelease(windowInfo);
    pid_t settings = [NSRunningApplication runningApplicationsWithBundleIdentifier:settingsBundleID]
                         .firstObject.processIdentifier;
    CGRect best = CGRectNull;
    for (NSDictionary *window in windows) {
        // By process: the owner's name is translated.
        if (settings == 0 || [window[(id)kCGWindowOwnerPID] intValue] != settings) {
            continue;
        }
        if ([window[(id)kCGWindowLayer] integerValue] != 0) {
            continue;
        }
        CGRect frame;
        if (!CGRectMakeWithDictionaryRepresentation(
                (__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &frame)) {
            continue;
        }
        if (frame.size.width < 300 || frame.size.height < 200) {
            continue;
        }
        if (CGRectIsNull(best) || frame.size.width * frame.size.height >
                                      best.size.width * best.size.height) {
            best = frame;
        }
    }
    return best;
}

/// Bumped by every pane request, so an older request's retries stand down.
static NSUInteger settingsRequest;

static BOOL settingsHasWindow(void) {
    NSArray<NSRunningApplication *> *apps =
        [NSRunningApplication runningApplicationsWithBundleIdentifier:settingsBundleID];
    if (apps.count == 0) {
        return NO;
    }
    pid_t pid = apps.firstObject.processIdentifier;
    NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
    for (NSDictionary *window in windows) {
        if ([window[(id)kCGWindowOwnerPID] intValue] == pid &&
            [window[(id)kCGWindowLayer] integerValue] == 0) {
            return YES;
        }
    }
    return NO;
}

/// Whether System Settings still has a real window anywhere, on another
/// Space or minimized included, rather than having been closed.
static BOOL settingsWindowExists(void) {
    NSArray<NSRunningApplication *> *apps =
        [NSRunningApplication runningApplicationsWithBundleIdentifier:settingsBundleID];
    if (apps.count == 0) {
        return NO;
    }
    pid_t pid = apps.firstObject.processIdentifier;
    NSArray *windows = CFBridgingRelease(
        CGWindowListCopyWindowInfo(kCGWindowListOptionAll, kCGNullWindowID));
    for (NSDictionary *window in windows) {
        if ([window[(id)kCGWindowOwnerPID] intValue] != pid ||
            [window[(id)kCGWindowLayer] integerValue] != 0) {
            continue;
        }
        CGRect frame;
        if (CGRectMakeWithDictionaryRepresentation(
                (__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &frame) &&
            frame.size.width >= 300 && frame.size.height >= 200) {
            return YES;
        }
    }
    return NO;
}

/// Opens System Settings at `url`. A System Settings that isn't running yet
/// drops the pane in the URL while it restores the pane it showed last, so
/// after a cold launch the URL goes again once its window is up and settled.
static void openSettingsPaneMayQuit(NSURL *url, BOOL mayQuit) {
    NSArray<NSRunningApplication *> *running =
        [NSRunningApplication runningApplicationsWithBundleIdentifier:settingsBundleID];
    BOOL cold = running.count == 0;
    NSUInteger request = ++settingsRequest;
    // A Settings window left on another Space would pull the whole screen
    // there, away from Matter. Quit it so it opens fresh on this Space.
    if (mayQuit && !cold && !settingsHasWindow() && settingsWindowExists()) {
        NSRunningApplication *settings = running.firstObject;
        [settings terminate];
        __block NSUInteger waits = 0;
        [NSTimer scheduledTimerWithTimeInterval:0.05 repeats:YES block:^(NSTimer *timer) {
            waits += 1;
            if (request != settingsRequest) {
                [timer invalidate];
                return;
            }
            if (!settings.terminated && waits < 40) {
                return;
            }
            [timer invalidate];
            openSettingsPaneMayQuit(url, NO);
        }];
        return;
    }
    [[NSWorkspace sharedWorkspace] openURL:url];
    if (!cold) {
        return;
    }
    __block NSUInteger polls = 0;
    [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
        polls += 1;
        if (request != settingsRequest || polls > 100) {
            [timer invalidate];
            return;
        }
        if (!settingsHasWindow()) {
            return;
        }
        [timer invalidate];
        for (NSNumber *delay in @[ @0.35, @1.2 ]) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay.doubleValue * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                if (request == settingsRequest) {
                    [[NSWorkspace sharedWorkspace] openURL:url];
                }
            });
        }
    }];
}

static void openSettingsPane(NSURL *url) {
    openSettingsPaneMayQuit(url, YES);
}

static NSRect appKitFrame(CGRect frame) {
    NSScreen *primary = NSScreen.screens.firstObject;
    if (primary == nil) {
        return NSRectFromCGRect(frame);
    }
    return NSMakeRect(
        frame.origin.x,
        primary.frame.size.height - frame.origin.y - frame.size.height,
        frame.size.width,
        frame.size.height
    );
}

/// TCC's own answer for `service`, read fresh each time: 0 granted, 1
/// refused, 2 not asked yet, or -1 when the preflight is unavailable.
static int tccPreflight(CFStringRef service) {
    static int (*preflight)(CFStringRef, CFDictionaryRef);
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        void *handle = dlopen(
            "/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW);
        if (handle != NULL) {
            preflight = dlsym(handle, "TCCAccessPreflight");
        }
    });
    return preflight != NULL ? preflight(service, NULL) : -1;
}

/// What System Settings shows now. AVFoundation and CoreGraphics keep the answer they read first
/// until the app restarts, so a grant made meanwhile reads from TCC.
int matter_permission_granted(int permission) {
    switch ((MatterPermission)permission) {
        case MatterPermissionAccessibility:
            return AXIsProcessTrusted();
        case MatterPermissionMicrophone:
            return [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] ==
                       AVAuthorizationStatusAuthorized ||
                   tccPreflight(CFSTR("kTCCServiceMicrophone")) == 0;
        case MatterPermissionScreenRecording:
            return CGPreflightScreenCaptureAccess() ||
                   tccPreflight(CFSTR("kTCCServiceScreenCapture")) == 0;
        case MatterPermissionFullDiskAccess:
            return tccPreflight(CFSTR("kTCCServiceSystemPolicyAllFiles")) == 0;
        case MatterPermissionInputMonitoring:
            return CGPreflightListenEventAccess() ||
                   tccPreflight(CFSTR("kTCCServiceListenEvent")) == 0;
    }
    return 0;
}

static void endFlight(void) {
    [flightTimer invalidate];
    flightTimer = nil;
    [flightPanel orderOut:nil];
    flightPanel = nil;
    flightLayer = nil;
    guideTile.hidden = NO;
    guidePanel.alphaValue = 1;
}

static void closeGuide(void) {
    endFlight();
    [guideTimer invalidate];
    guideTimer = nil;
    [guidePanel orderOut:nil];
    guidePanel = nil;
    guideTile = nil;
    guideSettingsURL = nil;
    sawSettingsWindow = NO;
    activePermission = 0;
}

/// Dismissed by the user, and with it the rest of the queue. Closing waits a turn of the run loop so the
/// panel is not torn down under the button that is still handling its click.
@interface MatterGuideCloser : NSObject
- (void)close:(id)sender;
@end

@implementation MatterGuideCloser
- (void)close:(id)sender {
    (void)sender;
    dispatch_async(dispatch_get_main_queue(), ^{
        guideQueue = nil;
        closeGuide();
    });
}
@end

static MatterGuideCloser *guideCloser;

@implementation MatterGuidePanel

- (BOOL)canBecomeKeyWindow {
    return YES;
}

/// Escape.
- (void)cancelOperation:(id)sender {
    [guideCloser close:sender];
}

@end

static CGFloat clamp01(CGFloat value) {
    return MIN(MAX(value, 0), 1);
}

static CGFloat easeInOutCubic(CGFloat t) {
    return t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2;
}

static CGFloat easeOutCubic(CGFloat t) {
    return 1 - pow(1 - t, 3);
}

/// Where the tile lands: its slot in the guide, in screen coordinates.
static NSPoint tileTarget(void) {
    NSRect slot = [guideTile convertRect:guideTile.bounds toView:nil];
    NSRect screen = [guidePanel convertRectToScreen:slot];
    return NSMakePoint(NSMidX(screen), NSMidY(screen));
}

static void placeFlight(NSPoint center, CGFloat scale, CGFloat blur, CGFloat opacity) {
    NSSize size = flightPanel.frame.size;
    [flightPanel setFrameOrigin:NSMakePoint(center.x - size.width / 2, center.y - size.height / 2)];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    flightLayer.transform = CATransform3DMakeScale(scale, scale, 1);
    flightLayer.opacity = (float)opacity;
    [flightLayer setValue:@(blur) forKeyPath:@"filters.blur.inputRadius"];
    [CATransaction commit];
}

static void stepFlight(void) {
    CFTimeInterval now = CACurrentMediaTime();
    if (flightStartedAt == 0) {
        // Lifted out of the row, waiting for System Settings to open.
        if (now - flightShownAt > flightPatience) {
            endFlight();
            return;
        }
        CGFloat t = easeOutCubic(clamp01((now - flightShownAt) / flightLift));
        placeFlight(NSMakePoint(flightOrigin.x, flightOrigin.y + 12 * t), 0.7 + 0.1 * t,
                    4 * (1 - t), t);
        return;
    }
    CGFloat t = clamp01((now - flightStartedAt) / flightDuration);
    CGFloat e = easeInOutCubic(t);
    NSPoint start = NSMakePoint(flightOrigin.x, flightOrigin.y + 12);
    NSPoint end = tileTarget();
    CGFloat distance = hypot(end.x - start.x, end.y - start.y);
    NSPoint control = NSMakePoint((start.x + end.x) / 2,
                                  MAX(start.y, end.y) + MIN(160, distance * 0.25));
    CGFloat u = 1 - e;
    NSPoint point = NSMakePoint(u * u * start.x + 2 * u * e * control.x + e * e * end.x,
                                u * u * start.y + 2 * u * e * control.y + e * e * end.y);
    placeFlight(point, 0.8 + 0.2 * e, 6 * sin(M_PI * e), 1);
    guidePanel.alphaValue = easeOutCubic(clamp01((t - 0.45) / 0.55));
    if (t >= 1) {
        endFlight();
    }
}

/// The click that asked for the guide, when it was in one of Matter's windows.
static BOOL clickInAppWindow(NSPoint point) {
    for (NSWindow *window in NSApp.windows) {
        if (window.visible && !window.ignoresMouseEvents && window != guidePanel && window != flightPanel &&
            NSPointInRect(point, window.frame)) {
            return YES;
        }
    }
    return NO;
}

/// Lifts a copy of the tile out of Matter's window at `origin`.
static void beginFlight(NSPoint origin, NSURL *bundleURL, NSSize tileSize) {
    flightOrigin = origin;
    flightShownAt = CACurrentMediaTime();
    flightStartedAt = 0;
    NSImage *icon = [[NSWorkspace sharedWorkspace] iconForFile:bundleURL.path];
    icon.size = NSMakeSize(32, 32);
    NSString *name = appListName(bundleURL);
    BOOL dark = isDark(systemAppearance());
    NSImage *image = [NSImage imageWithSize:tileSize
                                    flipped:NO
                             drawingHandler:^BOOL(NSRect rect) {
        drawTile(rect, icon, name, dark);
        return YES;
    }];

    NSSize size = NSMakeSize(tileSize.width + 2 * flightPadding, tileSize.height + 2 * flightPadding);
    flightPanel = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
                                             styleMask:NSWindowStyleMaskBorderless |
                                                       NSWindowStyleMaskNonactivatingPanel
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
    flightPanel.level = NSFloatingWindowLevel + 1;
    flightPanel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                     NSWindowCollectionBehaviorFullScreenAuxiliary;
    flightPanel.opaque = NO;
    flightPanel.backgroundColor = NSColor.clearColor;
    flightPanel.hasShadow = NO;
    flightPanel.ignoresMouseEvents = YES;
    flightPanel.hidesOnDeactivate = NO;
    flightPanel.releasedWhenClosed = NO;

    NSView *host = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
    host.layer = [CALayer layer];
    host.wantsLayer = YES;
    host.layerUsesCoreImageFilters = YES;
    flightLayer = [CALayer layer];
    flightLayer.bounds = CGRectMake(0, 0, tileSize.width, tileSize.height);
    flightLayer.position = CGPointMake(size.width / 2, size.height / 2);
    flightLayer.contents = image;
    flightLayer.contentsScale = NSScreen.mainScreen.backingScaleFactor;
    flightLayer.shadowOpacity = 0.25;
    flightLayer.shadowRadius = 12;
    flightLayer.shadowOffset = CGSizeMake(0, -6);
    CIFilter *blur = [CIFilter filterWithName:@"CIGaussianBlur"];
    blur.name = @"blur";
    [blur setValue:@0 forKey:kCIInputRadiusKey];
    flightLayer.filters = @[ blur ];
    [host.layer addSublayer:flightLayer];
    flightPanel.contentView = host;

    placeFlight(origin, 0.7, 4, 0);
    [flightPanel orderFrontRegardless];
    flightTimer = [NSTimer timerWithTimeInterval:1.0 / 120 repeats:YES block:^(NSTimer *timer) {
        (void)timer;
        stepFlight();
    }];
    [[NSRunLoop mainRunLoop] addTimer:flightTimer forMode:NSRunLoopCommonModes];
}

static void showNextGuide(BOOL fly, NSPoint click);

static void updateGuidePosition(void) {
    if (matter_permission_granted((int)activePermission)) {
        showNextGuide(NO, NSZeroPoint);
        return;
    }
    CGRect quartzFrame = currentSettingsFrame();
    if (CGRectIsNull(quartzFrame)) {
        if (!sawSettingsWindow) {
            return;
        }
        // Settings on another Space or minimized: wait for it, out of sight.
        [guidePanel orderOut:nil];
        if (settingsWindowExists()) {
            return;
        }
        // Closed with the permission still missing: bring the pane back
        // rather than leave the guide pointing at nothing.
        if (guideSettingsURL == nil || guideReopens >= guideReopenLimit) {
            closeGuide();
            return;
        }
        guideReopens += 1;
        sawSettingsWindow = NO;
        openSettingsPane(guideSettingsURL);
        return;
    }
    // Another app in front: out of sight, unless the keyboard is in the guide itself.
    if (!isSettings(NSWorkspace.sharedWorkspace.frontmostApplication) && !guidePanel.keyWindow) {
        if (flightPanel != nil && flightStartedAt != 0) {
            endFlight();
        }
        [guidePanel orderOut:nil];
        return;
    }
    sawSettingsWindow = YES;
    NSRect settings = appKitFrame(quartzFrame);
    NSSize size = guidePanel.frame.size;
    NSScreen *screen = nil;
    for (NSScreen *candidate in NSScreen.screens) {
        if (NSIntersectsRect(candidate.frame, settings)) {
            screen = candidate;
            break;
        }
    }
    if (screen == nil) {
        screen = NSScreen.mainScreen;
    }
    NSRect visible = screen != nil ? screen.visibleFrame : settings;
    CGFloat x = NSMaxX(settings) - size.width - 16;
    CGFloat y = NSMinY(settings) + 16;
    x = MIN(MAX(x, NSMinX(visible) + 8), NSMaxX(visible) - size.width - 8);
    y = MIN(MAX(y, NSMinY(visible) + 8), NSMaxY(visible) - size.height - 8);
    BOOL first = !guidePanel.visible;
    [guidePanel setFrameOrigin:NSMakePoint(x, y)];
    guidePanel.appearance = systemAppearance();
    if (flightPanel != nil && flightStartedAt == 0) {
        flightStartedAt = CACurrentMediaTime();
    }
    [guidePanel orderFrontRegardless];
    if (first && flightPanel == nil) {
        BOOL reduce = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
        guidePanel.alphaValue = 0;
        [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
            context.duration = reduce ? 0.12 : 0.24;
            context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
            guidePanel.animator.alphaValue = 1;
        }];
    }
}

/// Shows the guide for the first permission of the queue still missing, or closes it.
static void showNextGuide(BOOL fly, NSPoint click) {
    closeGuide();
    MatterPermission next = 0;
    while (next == 0 && guideQueue.count > 0) {
        MatterPermission candidate = (MatterPermission)guideQueue.firstObject.integerValue;
        [guideQueue removeObjectAtIndex:0];
        if (!matter_permission_granted((int)candidate)) {
            next = candidate;
        }
    }
    if (next == 0) {
        return;
    }
    activePermission = next;
    guideReopens = 0;

    NSURL *bundleURL = NSBundle.mainBundle.bundleURL.standardizedURL;
    NSString *appName = appListName(bundleURL);
    NSString *pane;
    NSString *list;
    switch (activePermission) {
        case MatterPermissionAccessibility:
            pane = @"Privacy_Accessibility";
            // macOS 27 renamed the Accessibility list.
            list = NSProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27
                ? @"deviceControl"
                : @"accessibility";
            break;
        case MatterPermissionMicrophone:
            pane = @"Privacy_Microphone";
            list = @"microphone";
            break;
        case MatterPermissionScreenRecording:
            pane = @"Privacy_ScreenCapture";
            list = @"screenRecording";
            break;
        case MatterPermissionFullDiskAccess:
            pane = @"Privacy_AllFiles";
            list = @"fullDiskAccess";
            break;
        case MatterPermissionInputMonitoring:
            pane = @"Privacy_ListenEvent";
            list = @"inputMonitoring";
            break;
    }
    // The Microphone list only holds apps that asked, so a refused
    // microphone is switched on rather than dragged in.
    BOOL draggable = activePermission != MatterPermissionMicrophone;
    NSURL *settingsURL = [NSURL URLWithString:[NSString stringWithFormat:
        @"x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?%@", pane]];
    openSettingsPane(settingsURL);
    guideSettingsURL = settingsURL;

    NSSize panelSize = NSMakeSize(480, draggable ? 116 : 60);
    guidePanel = [[MatterGuidePanel alloc]
        initWithContentRect:NSMakeRect(0, 0, panelSize.width, panelSize.height)
                  styleMask:NSWindowStyleMaskBorderless |
                            NSWindowStyleMaskNonactivatingPanel |
                            NSWindowStyleMaskFullSizeContentView
                    backing:NSBackingStoreBuffered
                      defer:NO];
    guidePanel.floatingPanel = YES;
    guidePanel.level = NSFloatingWindowLevel;
    guidePanel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                    NSWindowCollectionBehaviorFullScreenAuxiliary;
    guidePanel.opaque = NO;
    guidePanel.backgroundColor = NSColor.clearColor;
    guidePanel.hasShadow = YES;
    guidePanel.hidesOnDeactivate = NO;
    guidePanel.releasedWhenClosed = NO;
    guidePanel.becomesKeyOnlyIfNeeded = YES;
    guidePanel.appearance = systemAppearance();

    NSView *content = [[MatterGuideContentView alloc] initWithFrame:NSMakeRect(0, 0, panelSize.width, panelSize.height)];
    content.wantsLayer = YES;

    NSString *text = fill(fill(words(draggable ? @"drag" : @"switchOn"), @"{app}", appName),
                          @"{list}", words(list));
    guidePanel.title = text;
    NSTextField *instruction = [NSTextField labelWithString:text];
    instruction.frame = NSMakeRect(18, draggable ? 73 : 18, panelSize.width - 48, 24);
    instruction.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    instruction.textColor = NSColor.labelColor;
    instruction.allowsDefaultTighteningForTruncation = YES;
    [content addSubview:instruction];

    if (guideCloser == nil) {
        guideCloser = [MatterGuideCloser new];
    }
    NSImage *mark = [NSImage imageWithSystemSymbolName:@"xmark.circle.fill"
                              accessibilityDescription:words(@"close")];
    NSButton *close = [NSButton buttonWithImage:mark target:guideCloser action:@selector(close:)];
    close.contentTintColor = NSColor.tertiaryLabelColor;
    close.bordered = NO;
    close.toolTip = words(@"close");
    close.frame = NSMakeRect(panelSize.width - 26, panelSize.height - 26, 16, 16);
    [content addSubview:close];

    if (draggable) {
        MatterGuideDragView *dragView = [[MatterGuideDragView alloc]
            initWithFrame:NSMakeRect(18, 17, panelSize.width - 36, 44)
                 bundleURL:bundleURL];
        [content addSubview:dragView];
        guideTile = dragView;
    }
    guidePanel.contentView = content;
    guidePanel.initialFirstResponder = guideTile != nil ? guideTile : close;
    [guidePanel recalculateKeyViewLoop];
    if (draggable && fly) {
        guideTile.hidden = YES;
        guidePanel.alphaValue = 0;
        beginFlight(click, bundleURL, guideTile.frame.size);
    }

    guideTimer = [NSTimer scheduledTimerWithTimeInterval:0.12
                                                 repeats:YES
                                                   block:^(NSTimer *timer) {
        (void)timer;
        updateGuidePosition();
    }];
    updateGuidePosition();
}

/// Walks through the missing permissions of `request`, a JSON object: `permissions` (numbers),
/// `words`, and `from`, the click that asked, in global screen points from the top left of the
/// primary screen. Without it, or outside Matter's windows, the mouse stands in. Returns the
/// permission now shown, or 0 when none is missing.
int matter_permission_guide_show(const char *request) {
    if (!NSThread.isMainThread || request == NULL) {
        return 0;
    }
    NSData *data = [NSData dataWithBytes:request length:strlen(request)];
    NSDictionary *input = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![input isKindOfClass:NSDictionary.class]) {
        return 0;
    }
    guideQueue = [input[@"permissions"] mutableCopy];
    guideWords = input[@"words"];
    NSPoint click = NSEvent.mouseLocation;
    NSDictionary *from = input[@"from"];
    NSScreen *primary = NSScreen.screens.firstObject;
    if ([from isKindOfClass:NSDictionary.class] && primary != nil) {
        NSPoint given = NSMakePoint([from[@"x"] doubleValue],
                                    primary.frame.size.height - [from[@"y"] doubleValue]);
        if (clickInAppWindow(given)) {
            click = given;
        }
    }
    BOOL fly = clickInAppWindow(click) &&
               !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    showNextGuide(fly, click);
    return (int)activePermission;
}

/// The permission the guide shows now, or 0 once it is closed.
int matter_permission_guide_active(void) {
    return (int)activePermission;
}

/// Moves on from `permission`, for a grant the app saw before this did.
void matter_permission_guide_granted(int permission) {
    if (NSThread.isMainThread && activePermission != 0 && (int)activePermission == permission) {
        showNextGuide(NO, NSZeroPoint);
    }
}

/// Closes the guide, if one is up.
void matter_permission_guide_close(void) {
    if (NSThread.isMainThread) {
        guideQueue = nil;
        closeGuide();
    }
}
