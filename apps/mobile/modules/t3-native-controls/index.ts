import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

type PdfPageText = { pageCount: number; text: string };

const native =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<{
        readPdfPageText?(uri: string, page: number): Promise<PdfPageText>;
      }>("T3NativeControls")
    : null;

export const supportsPdfPageText = typeof native?.readPdfPageText === "function";

export async function readPdfPageText(uri: string, page: number): Promise<PdfPageText> {
  if (!native?.readPdfPageText) throw new Error("PDF page text is unavailable.");
  if (!Number.isSafeInteger(page) || page < 1) throw new RangeError("Invalid PDF page.");
  return native.readPdfPageText(uri, page);
}
