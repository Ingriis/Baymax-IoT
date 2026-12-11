import { CONFIG } from './config.js?v=rest-default-1';
import { createAudioManager } from './audio-manager.js?v=movil-directo-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=rest-only';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
