import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import type { ComponentProps } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import type { SettingsRow } from "../settings/components/SettingsRow";
import { forgetAwakeSession } from "./session";

type Row = ComponentProps<typeof SettingsRow> & { readonly id: string };

/** Settings' Awake rows: the member's boxes, and Sign out. */
export function useAwakeSettingsRows(): Row[] {
  const gt = useGT();
  const boxes = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    catalog.isReady ? catalog.entries.size : null,
  );
  const signOut = () =>
    Dialog.alert(
      gt`Sign out of ${{ product: "Awake" }}?`,
      gt`Your boxes leave this phone until you sign in again. They keep running in ${{ product: "Awake" }}.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Sign out`,
          style: "destructive",
          onPress: () => void forgetAwakeSession(),
        },
      ],
    );
  return [
    {
      id: "SettingsEnvironments",
      icon: "desktopcomputer",
      label: gt`Boxes`,
      ...(boxes === null ? {} : { value: `${boxes}`, valuePosition: "trailing" as const }),
      target: "SettingsEnvironments",
    },
    {
      id: "awake-sign-out",
      icon: "person.crop.circle",
      label: gt`Sign out of ${{ product: "Awake" }}`,
      onPress: signOut,
    },
  ];
}
