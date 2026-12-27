import { ScrollView } from "@getpaseo/plugin/client/ui";
import * as sdkUi from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { View } from "react-native";

// Paseo 0.20 apps leave the popover's scrolling to the plugin. Older apps scroll the popover themselves, and a second
// scroller in their phone sheet would also set the sheet's height. The SDK gives no app version, but `sdkUi`, which the
// app supplies, has `ComposerPill` only from 0.20 on.
const appScrollsPopover = !("ComposerPill" in sdkUi);

export function PopoverBody({ children }: { children: ReactNode }) {
  if (appScrollsPopover) return <>{children}</>;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </View>
  );
}
