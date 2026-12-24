// Postcss configuration
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
    // Add CSS nesting support
    'postcss-nesting': true,
    // Add custom properties fallbacks
    'postcss-custom-properties': {
      preserve: true,
    },
  },
};
