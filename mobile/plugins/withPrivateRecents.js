const { withMainActivity } = require('expo/config-plugins');

// Android 13+ can hide the task thumbnail without blocking user screenshots.
module.exports = function withPrivateRecents(config) {
  return withMainActivity(config, (config) => {
    const activity = config.modResults;
    const anchor = /^([ \t]*)super\.onCreate\([^\n)]*\);?/m;
    if (activity.contents.includes('setRecentsScreenshotEnabled(false)')) return config;
    if (activity.language !== 'kt' || !anchor.test(activity.contents)) {
      throw new Error('DayMark: cannot locate MainActivity.onCreate in the Android template.');
    }
    activity.contents = activity.contents.replace(anchor, [
      '$&',
      '$1if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {',
      '$1  setRecentsScreenshotEnabled(false)',
      '$1}',
    ].join('\n'));
    return config;
  });
};
