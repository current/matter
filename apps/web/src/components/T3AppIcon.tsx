// The external T3 Code GitHub App keeps its own identity.
import appIconUrl from "./github-t3-app.png";

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
