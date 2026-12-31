import { CLOUD_SPEECH_LABELS, type CloudSpeechProvider } from "@t3tools/contracts/speech";
import type { useGT } from "gt-react-native";

import { pageOptions } from "../../navigation/matterScreenOptions";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import { AboutScreen } from "./AboutScreen";
import { DiagnosticsScreen } from "./DiagnosticsScreen";
import { LabsScreen } from "./LabsScreen";
import {
  type LegalDocumentKind,
  LegalDocumentScreen,
  LegalScreen,
  legalDocumentTitle,
} from "./LegalScreens";
import { LicenseScreen, LicensesScreen, licenseTitle } from "./LicensesScreens";
import { NotificationsScreen } from "./NotificationsScreen";
import { StorageScreen } from "./StorageScreen";
import { VoiceCloudProviderScreen, VoiceCloudScreen } from "./voice/VoiceCloudScreens";
import { VoiceLibraryScreen } from "./voice/VoiceLibraryScreen";
import { VoiceModelsScreen } from "./voice/VoiceModelsScreen";
import { VoiceScreen } from "./voice/VoiceScreen";

export type SystemPagesParamList = {
  Notifications: undefined;
  Voice: undefined;
  VoiceModels: { readonly environmentId: string };
  /** ElevenLabs' public voices, searched with that machine's key. */
  VoiceLibrary: { readonly environmentId: string; readonly selectedVoiceId: string | null };
  /** A machine's cloud transcription providers. */
  VoiceCloud: { readonly environmentId: string };
  /** One provider's key (and model, for routed providers). `enable` makes it the method on save. */
  VoiceCloudProvider: {
    readonly environmentId: string;
    readonly provider: CloudSpeechProvider;
    readonly enable: boolean;
  };
  Labs: undefined;
  Diagnostics: undefined;
  Storage: undefined;
  Licenses: undefined;
  License: { readonly entryKey: string };
  Legal: undefined;
  LegalDocument: { readonly document: LegalDocumentKind };
  About: undefined;
};

export function systemPages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="Notifications"
      name="Notifications"
      component={NotificationsScreen}
      options={pageOptions(gt`Notifications`)}
    />,
    <Stack.Screen
      key="Voice"
      name="Voice"
      component={VoiceScreen}
      options={{ ...pageOptions(gt`Voice & Dictation`), headerBackTitle: gt`Back` }}
    />,
    <Stack.Screen
      key="VoiceModels"
      name="VoiceModels"
      component={VoiceModelsScreen}
      options={pageOptions(gt`Transcription Model`)}
    />,
    <Stack.Screen
      key="VoiceLibrary"
      name="VoiceLibrary"
      component={VoiceLibraryScreen}
      options={pageOptions(gt`Voice Library`)}
    />,
    <Stack.Screen
      key="VoiceCloud"
      name="VoiceCloud"
      component={VoiceCloudScreen}
      options={pageOptions(gt`Cloud Providers`)}
    />,
    <Stack.Screen
      key="VoiceCloudProvider"
      name="VoiceCloudProvider"
      component={VoiceCloudProviderScreen}
      options={({ route }) => pageOptions(CLOUD_SPEECH_LABELS[route.params.provider])}
    />,
    <Stack.Screen key="Labs" name="Labs" component={LabsScreen} options={pageOptions(gt`Labs`)} />,
    <Stack.Screen
      key="Diagnostics"
      name="Diagnostics"
      component={DiagnosticsScreen}
      options={pageOptions(gt`Diagnostics`)}
    />,
    <Stack.Screen
      key="Storage"
      name="Storage"
      component={StorageScreen}
      options={pageOptions(gt`Storage`)}
    />,
    <Stack.Screen
      key="Licenses"
      name="Licenses"
      component={LicensesScreen}
      options={pageOptions(gt`Open Source Licenses`)}
    />,
    <Stack.Screen
      key="License"
      name="License"
      component={LicenseScreen}
      options={({ route }) => pageOptions(licenseTitle(route.params.entryKey))}
    />,
    <Stack.Screen
      key="Legal"
      name="Legal"
      component={LegalScreen}
      options={pageOptions(gt`Legal`)}
    />,
    <Stack.Screen
      key="LegalDocument"
      name="LegalDocument"
      component={LegalDocumentScreen}
      options={({ route }) => pageOptions(legalDocumentTitle(route.params.document, gt), false)}
    />,
    <Stack.Screen
      key="About"
      name="About"
      component={AboutScreen}
      options={pageOptions(gt`About`)}
    />,
  ];
}
