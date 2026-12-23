/** The whole utterance only agrees: "yes", "sure, go ahead". "Please open Safari" does not. */
const ASSENT =
  /^(?:(?:yes|yeah|yep|yup|sure|correct|right|exactly|okay|ok|do it|go ahead|please|that one)[,.! ]*)+$/i;

export const isVoiceAssent = (utterance: string) => ASSENT.test(utterance.trim());
