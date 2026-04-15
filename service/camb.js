import { translate } from '../providers/camb.js';
import { translateConfig } from '../config.js';

export default async function translateWithCamb(text, sourceLanguage, targetLanguage) {
  return translate(text, targetLanguage || translateConfig.targetLanguage, {
    sourceLanguage: sourceLanguage || translateConfig.sourceLanguage,
  });
}
