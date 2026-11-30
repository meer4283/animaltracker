import React from 'react';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons/static';
import type { StyleProp, TextStyle } from 'react-native';
import { colors } from '../theme';

export type IonName = React.ComponentProps<typeof Ionicons>['name'];
export type MdiName = React.ComponentProps<typeof MaterialDesignIcons>['name'];

type Props = { size?: number; color?: string; style?: StyleProp<TextStyle> };

/** Ionicons - UI chrome (navigation, actions). */
export function Icon({ name, size = 20, color = colors.ink, style }: Props & { name: IonName }) {
  return <Ionicons name={name} size={size} color={color} style={style} />;
}

/** Material Design Icons - domain glyphs (animals, medicine, breeding). */
export function MIcon({ name, size = 20, color = colors.ink, style }: Props & { name: MdiName }) {
  return <MaterialDesignIcons name={name} size={size} color={color} style={style} />;
}

export const SPECIES_ICON: Record<string, MdiName> = {
  COW: 'cow',
  BUFFALO: 'cow',
  GOAT: 'sheep',
  SHEEP: 'sheep',
  CAMEL: 'horse-variant',
  HORSE: 'horse',
  DONKEY: 'horse-variant',
  DOG: 'dog',
  CAT: 'cat',
  POULTRY: 'duck',
  RABBIT: 'rabbit',
  OTHER: 'paw',
};

export const ACTIVITY_ICON: Record<string, MdiName> = {
  PURCHASE: 'cart-outline',
  BIRTH: 'baby-carriage',
  WEIGHT: 'scale-bathroom',
  HEALTH: 'stethoscope',
  MEDICATION: 'pill',
  DOSE: 'needle',
  REPRODUCTION: 'gender-female',
  PHOTO: 'camera-outline',
  FEEDING: 'barley',
  NOTE: 'note-text-outline',
  STATUS_CHANGE: 'swap-horizontal',
  AI_REPORT: 'robot-outline',
};

export const EXPERT_ICON: Record<string, MdiName> = {
  GENERAL_VET: 'stethoscope',
  MEDICAL: 'pill',
  GYNECOLOGIST: 'gender-female',
  NUTRITIONIST: 'barley',
  GROWTH_ANALYST: 'chart-line',
  CARETAKER: 'robot-happy-outline',
};
