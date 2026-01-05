
export interface ColorState {
  base: string;     // The color detected in the original image
  target: string;   // The color the user wants to change it to
  isTransparent: boolean;
}

export interface ImageProcessingConfig {
  bg: ColorState;
  fg: ColorState;
}

export type SamplingMode = 'none' | 'bg' | 'fg';

export interface ProcessingState {
  isLoading: boolean;
  message: string;
}
