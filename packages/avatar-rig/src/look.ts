/**
 * What a person looks like, as the rig sees it.
 *
 * The canonical type is `AvatarAppearance` in `@carstasy/shared-types`; this re-exports
 * it, and its vocabulary, under the name the rig has always used for it. There is one
 * representation of an avatar's appearance (CLAUDE.md §7), and it is that one.
 */

export type {
  AvatarGender,
  BottomStyle,
  BrowStyle,
  EyeShape,
  EyewearStyle,
  FaceLook,
  FaceShape,
  FacialHair,
  Garment,
  HairStyle,
  HeadwearStyle,
  MouthStyle,
  OuterStyle,
  ShoeStyle,
  SkinDetail,
  TopStyle,
} from '@carstasy/shared-types';
export type { AvatarAppearance as AvatarLook } from '@carstasy/shared-types';
