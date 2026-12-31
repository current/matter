import { useAuth } from "@clerk/expo";
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { pairingErrorText } from "@t3tools/client-runtime/matter/pairing-error";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useGT, useMessages } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from "react";
import {
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { pairEnvironment } from "../../../../state/use-remote-environment-registry";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import {
  autoConnectReport,
  devAutoConnectAttemptAtom,
  pairingLinksAllowed,
} from "../../../connection/devAutoConnect";
import {
  buildPairingUrl,
  canPair,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
} from "../../../connection/pairing";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { confirmBarItems } from "../ui/confirmBarItem";
import { FormErrorReveal } from "../ui/formErrorReveal";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterTint,
  useMatterTintFill,
  usePageMargins,
} from "../ui/tokens";
import { shouldPrioritizeConnectSection } from "../onboarding/onboardingFlow";
import { Footer } from "../settings/scheduled/ScheduledTaskFields";
import { MatterConnectSection } from "./MatterConnectSection";

const SCAN_HEIGHT = 236;
/** Shorter than any iPhone held upright but the Duo folded shut. */
const SHORT_PAGE = 700;
const RETICLE = 148;
// With a hardware keyboard UIKit still reports the field's thin assistant bar.
const KEYS_MIN_HEIGHT = 120;

export interface MatterPairingFormProps {
  /** A pairing link's URL; only development builds pass one (see `pairingLinksAllowed`). */
  readonly pairingUrl?: string;
  /** Adds the pairing as another route to this machine; pairing a different machine fails. */
  readonly routeFor?: EnvironmentId;
  readonly onPaired: () => void;
  /** A pushed page, not a sheet, so its bar is the vertical one where the iPhone Duo has that. */
  readonly page?: boolean;
  /**
   * Lays the form across the iPhone Duo's two halves, held as a book: the scanner on the left
   * half, the fields on the right. `start` and `end` are the crease's edges in the page.
   */
  readonly spread?: { readonly start: number; readonly end: number } | null;
}

/**
 * Pair with a machine: scan the QR code Matter shows, or type its address and pairing code (a whole
 * pairing link pasted into Address fills both). Connect lives in the bar, as in a system form.
 */
export function MatterPairingForm(props: MatterPairingFormProps) {
  return hasCloudPublicConfig() ? (
    <CloudAwareMatterPairingForm {...props} />
  ) : (
    <MatterPairingFormContent {...props} signedInToConnect={false} />
  );
}

function CloudAwareMatterPairingForm(props: MatterPairingFormProps) {
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  return <MatterPairingFormContent {...props} signedInToConnect={isSignedIn === true} />;
}

function MatterPairingFormContent(
  props: MatterPairingFormProps & { readonly signedInToConnect: boolean },
) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation();
  const margins = usePageMargins();
  const routePairingUrl = pairingLinksAllowed() ? (props.pairingUrl?.trim() ?? "") : "";
  const [initial] = useState(() => parsePairingUrl(routePairingUrl));
  const [host, setHost] = useState(initial.host);
  const [code, setCode] = useState(initial.code);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ownAttempt, setOwnAttempt] = useState(false);
  const attempt = useAtomValue(devAutoConnectAttemptAtom);
  const autoConnect = autoConnectReport(attempt, routePairingUrl, ownAttempt);
  const [sawAutoConnect, setSawAutoConnect] = useState(false);
  if (autoConnect.connecting && !sawAutoConnect) setSawAutoConnect(true);
  const autoPaired = sawAutoConnect && attempt === null;
  const connecting = submitting || autoConnect.connecting;
  const error = submitError ?? autoConnect.error;
  const [permission, requestPermission] = useCameraPermissions();
  const focused = useIsFocused();
  const connectFirst = shouldPrioritizeConnectSection({
    signedInToConnect: props.signedInToConnect,
    routeFor: props.routeFor,
    routePairingUrl,
  });
  const [scanned, setScanned] = useState(false);
  // Wait for a tap when Matter Connect machines come first, and park the camera after a good scan.
  const [cameraPaused, setCameraPaused] = useState(connectFirst);
  const [scanLocked, setScanLocked] = useState(false);
  const cameraActive = permission?.granted === true && focused && !scanned && !cameraPaused;
  const canConnect = !connecting && canPair(host, code);
  const { onPaired } = props;
  const reveal = use(FormErrorReveal);
  const codeInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const mountedRef = useRef(true);
  const scanUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount and clears any pending scan unlock timer so an in-flight pairing cannot update or navigate after dismissal
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scanUnlockTimerRef.current !== null) {
        clearTimeout(scanUnlockTimerRef.current);
        scanUnlockTimerRef.current = null;
      }
    };
  }, []);

  const edit = () => {
    setSubmitError(null);
    setOwnAttempt(true);
  };

  const submit = async () => {
    if (!canConnect) return;
    setOwnAttempt(true);
    setSubmitting(true);
    const outcome = await pairEnvironment(buildPairingUrl(host, code), props.routeFor);
    if (!mountedRef.current) return;
    setSubmitting(false);
    setSubmitError(
      outcome.cause === undefined ? outcome.error : pairingErrorText(outcome.cause, m),
    );
    if (!navigation.isFocused()) return;
    if (outcome.ok) {
      successHaptic();
      onPaired();
    } else {
      errorHaptic();
      reveal?.failed();
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a development link pairs on its own; once it lands, the form closes as its own Connect would
  useEffect(() => {
    if (autoPaired) onPaired();
  }, [autoPaired, onPaired]);

  const submitFromBar = useEffectEvent(() => void submit());
  const tintFill = useMatterTintFill();
  const tint = useMatterTint();
  const barEdge = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  const verticalBar = props.page === true && barEdge !== "none";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Connect is a native bar button, which only takes its state through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: () => [
        ...confirmBarItems({
          title: gt`Connect`,
          enabled: canConnect,
          busy: connecting,
          fill: tintFill,
          spinner: !verticalBar,
          onPress: () => submitFromBar(),
        }),
      ],
    });
  }, [navigation, gt, connecting, canConnect, tintFill, verticalBar]);

  const scanPress = async () => {
    const result = await requestPermission();
    if (!mountedRef.current) return;
    if (result.granted) {
      setScanned(false);
      setCameraPaused(false);
      return;
    }
    if (result.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Camera access was denied for this app. Open Settings to enable it.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const onScan = ({ data }: { readonly data: string }) => {
    if (scanLocked) return;
    setScanLocked(true);
    try {
      const pairing = parsePairingUrl(extractPairingUrlFromQrPayload(data));
      setHost(pairing.host);
      setCode(pairing.code);
      setScanned(true);
      setCameraPaused(true);
      setScanLocked(false);
      edit();
      successHaptic();
    } catch (cause) {
      errorHaptic();
      Dialog.alert(
        gt`Invalid QR code`,
        cause instanceof Error
          ? (errorDisplayMessage(cause, m) ?? cause.message)
          : gt`Scanned QR code was not recognized.`,
      );
      scanUnlockTimerRef.current = setTimeout(() => {
        scanUnlockTimerRef.current = null;
        if (mountedRef.current) setScanLocked(false);
      }, 600);
    }
  };

  const changeHost = (value: string) => {
    const pairing = parsePairingUrl(value);
    if (pairing.code) {
      setHost(pairing.host);
      setCode(pairing.code);
    } else setHost(value);
    edit();
  };

  // The Duo folded shut has no room for the scanner, the fields and the keyboard, so the scanner
  // shuts as the keys rise and Code stays above them. It shuts in one commit that UIKit animates,
  // never by a height that runs with the keys: a refused code is placed by where the fields stand,
  // and a height still on its way had it measured under the scanner and left behind the keyboard.
  const { height: windowHeight } = useWindowDimensions();
  const typing = useTypingHere();
  const scannerShut = typing && windowHeight < SHORT_PAGE && !props.spread;
  const toStart = useEffectEvent(() => reveal?.toStart());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native list scrolled the field over the keys with the scanner still open; without it the fields fit from the page's start
  useEffect(() => {
    if (scannerShut) toStart();
  }, [scannerShut]);
  const connectSection = props.routeFor ? null : <MatterConnectSection onConnected={onPaired} />;
  const scanner = (
    <View style={[readableColumn(margins), { marginBottom: MatterSpace.sectionGap }]}>
      <Pressable
        accessibilityRole={cameraActive ? undefined : "button"}
        accessibilityLabel={cameraActive ? gt`QR code scanner` : gt`Scan QR code`}
        accessibilityHint={
          cameraActive ? undefined : gt`Uses the camera to read the code Matter shows`
        }
        disabled={cameraActive}
        onPress={() => void scanPress()}
        style={[styles.scan, cameraActive ? styles.scanLive : null]}
      >
        {cameraActive ? (
          <CameraView
            active
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={onScan}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View pointerEvents="none" style={styles.scanContent}>
          {cameraActive ? (
            <View style={styles.reticle} />
          ) : (
            <MSymbol
              name={scanned ? "checkmark.circle.fill" : "qrcode.viewfinder"}
              size={44}
              weight="light"
              tintColor={scanned ? MatterColors.green : tint}
            />
          )}
          <MText
            variant="headline"
            align="center"
            color={cameraActive ? undefined : "label"}
            style={[styles.scanTitle, cameraActive ? styles.liveTitle : null]}
          >
            {cameraActive
              ? gt`Point at the QR code`
              : scanned
                ? gt`Code scanned`
                : gt`Scan QR Code`}
          </MText>
          <MText
            variant="footnote"
            align="center"
            color={cameraActive ? undefined : "secondaryLabel"}
            style={cameraActive ? styles.liveCaption : null}
          >
            {scanned
              ? gt`Tap to scan again`
              : gt`On your machine: Matter → Settings → Sharing & access`}
          </MText>
        </View>
      </Pressable>
    </View>
  );
  const fields = (
    <>
      <MSection
        header={gt`Enter Manually`}
        footer={
          <Footer
            error={error}
            // Also over the last try's error, which keeps its room until this one ends.
            instead={connecting && (verticalBar || error) ? gt`Connecting…` : null}
          >
            {error
              ? null
              : gt`For machines on your local network or tailnet. The machine keeps its own provider credentials.`}
          </Footer>
        }
      >
        <FieldRow
          label={gt`Address`}
          value={host}
          placeholder="192.168.1.100:3773"
          keyboardType="url"
          returnKeyType="next"
          onChangeText={changeHost}
          onSubmitEditing={() => codeInputRef.current?.focus()}
        />
        <FieldRow
          inputRef={codeInputRef}
          label={gt({ context: "pairing code field" })`Code`}
          value={code}
          placeholder={gt`Pairing code`}
          returnKeyType="go"
          onChangeText={(value) => {
            setCode(value);
            edit();
          }}
          onSubmitEditing={() => void submit()}
        />
      </MSection>
      {connectFirst ? null : connectSection}
    </>
  );
  if (!props.spread) {
    return (
      <>
        {connectFirst ? connectSection : null}
        <View
          accessibilityElementsHidden={scannerShut}
          style={[styles.scannerFold, scannerShut ? styles.scannerShut : null]}
        >
          {scanner}
        </View>
        {fields}
      </>
    );
  }
  return (
    <View style={styles.spread}>
      <View style={{ width: props.spread.start }}>{scanner}</View>
      <View style={[styles.spreadPage, { marginLeft: props.spread.end - props.spread.start }]}>
        {connectFirst ? connectSection : null}
        {fields}
      </View>
    </View>
  );
}

/** Whether the on-screen keyboard is up, the change laid out with the keys' own motion. */
function useTypingHere(): boolean {
  const [typing, setTyping] = useState(() => (Keyboard.metrics()?.height ?? 0) > KEYS_MIN_HEIGHT);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the system keyboard
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener("keyboardWillShow", (event) => {
        if (event.endCoordinates.height <= KEYS_MIN_HEIGHT) return;
        Keyboard.scheduleLayoutAnimation(event);
        setTyping(true);
      }),
      Keyboard.addListener("keyboardWillHide", (event) => {
        Keyboard.scheduleLayoutAnimation(event);
        setTyping(false);
      }),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return typing;
}

function FieldRow({
  inputRef,
  ...props
}: {
  readonly inputRef?: Ref<ComponentRef<typeof TextInput>>;
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly keyboardType?: "url";
  readonly returnKeyType?: "next" | "go";
  readonly onChangeText: (value: string) => void;
  readonly onSubmitEditing?: () => void;
}) {
  const stacked = useAccessibilityTextSize();
  return (
    <View style={[styles.field, stacked ? styles.fieldStacked : null]}>
      <MText
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={stacked ? undefined : styles.fieldLabel}
      >
        {props.label}
      </MText>
      <TextInput
        ref={inputRef}
        accessibilityLabel={props.label}
        value={props.value}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        keyboardType={props.keyboardType}
        returnKeyType={props.returnKeyType}
        // The keyboard stays up for the next field, and to put right what Connect refused.
        submitBehavior="submit"
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
        lineBreakModeIOS="middle"
        clearButtonMode="while-editing"
        onChangeText={props.onChangeText}
        onSubmitEditing={props.onSubmitEditing}
        style={[styles.input, stacked ? styles.inputStacked : null]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: "row", alignItems: "flex-start" },
  spreadPage: { flex: 1 },
  scannerFold: { overflow: "hidden" },
  scannerShut: { height: 0, opacity: 0 },
  scan: {
    minHeight: SCAN_HEIGHT,
    borderRadius: MatterSpace.groupRadius,
    borderCurve: "continuous",
    overflow: "hidden",
    // A grouped card like the fields under it until the camera runs, then the viewfinder's black.
    backgroundColor: MatterColors.groupedCell,
  },
  scanLive: { backgroundColor: "#000" },
  scanContent: {
    minHeight: SCAN_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  reticle: {
    width: RETICLE,
    height: RETICLE,
    borderRadius: 28,
    borderCurve: "continuous",
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.85)",
    marginBottom: 8,
  },
  scanTitle: { marginTop: 6 },
  liveTitle: { color: "#fff" },
  liveCaption: { color: "rgba(255,255,255,0.7)" },
  field: {
    minHeight: MatterSpace.rowMinHeight + 8,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    gap: 12,
  },
  fieldStacked: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingVertical: 10,
    gap: 4,
  },
  fieldLabel: { width: 76 },
  input: {
    flex: 1,
    alignSelf: "stretch",
    fontSize: 17,
    color: MatterColors.label,
  },
  inputStacked: { minHeight: 36 },
});
