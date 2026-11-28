// server/weatherService.ts
// Secure backend weather retrieval for LEO Voice Assistant

export interface WeatherData {
  locationName: string;
  temperatureC: number;
  condition: string;
  humidity: number;
  windKmh: number;
  rainProbability?: number;
  forecastSummary?: string;
  severeAlert?: string | null;
}

/**
 * Retrieves weather using either OpenWeatherMap or WeatherAPI.com based on key format or configured provider.
 * Keeps API keys securely on the backend in environment variables.
 */
export async function getWeatherData(
  location = 'Bangalore',
  forecastDays = 2
): Promise<WeatherData | null> {
  const apiKey = process.env.WEATHER_API_KEY || process.env.OPENWEATHER_API_KEY || '';

  if (!apiKey) {
    console.warn('[WeatherService] No WEATHER_API_KEY configured in backend environment.');
    return null;
  }

  // Detect WeatherAPI.com (typically 31-32 alphanumeric characters) vs OpenWeatherMap (32 hex characters)
  // We try WeatherAPI.com first if standard format, or fallback to OpenWeatherMap
  try {
    // 1. Try WeatherAPI.com forecast endpoint
    const weatherApiUrl = `https://api.weatherapi.com/v1/forecast.json?key=${apiKey}&q=${encodeURIComponent(
      location
    )}&days=${forecastDays}&aqi=no&alerts=yes`;

    const res = await fetch(weatherApiUrl);
    if (res.ok) {
      const data = await res.json();
      const current = data.current;
      const forecastDay = data.forecast?.forecastday?.[0];
      const tomorrowDay = data.forecast?.forecastday?.[1];

      let forecastSummary = '';
      if (tomorrowDay) {
        forecastSummary = `Tomorrow: ${tomorrowDay.day?.condition?.text || 'Partly cloudy'}, high of ${Math.round(
          tomorrowDay.day?.maxtemp_c
        )}°C and low of ${Math.round(tomorrowDay.day?.mintemp_c)}°C with ${
          tomorrowDay.day?.daily_chance_of_rain || 0
        }% chance of rain.`;
      }

      const alertMsg = data.alerts?.alert?.[0]?.headline || null;

      return {
        locationName: `${data.location?.name}, ${data.location?.region || data.location?.country}`,
        temperatureC: Math.round(current.temp_c),
        condition: current.condition?.text || 'Clear',
        humidity: current.humidity,
        windKmh: Math.round(current.wind_kph),
        rainProbability: forecastDay?.day?.daily_chance_of_rain || 0,
        forecastSummary,
        severeAlert: alertMsg
      };
    }
  } catch (err: any) {
    console.warn('[WeatherService] WeatherAPI attempt failed, trying OpenWeatherMap:', err.message);
  }

  // 2. Fallback to OpenWeatherMap
  try {
    const owmUrl = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(
      location
    )}&units=metric&appid=${apiKey}`;

    const res = await fetch(owmUrl);
    if (res.ok) {
      const data = await res.json();
      return {
        locationName: `${data.name}, ${data.sys?.country}`,
        temperatureC: Math.round(data.main?.temp),
        condition: data.weather?.[0]?.description || 'Clear',
        humidity: data.main?.humidity,
        windKmh: Math.round((data.wind?.speed || 0) * 3.6),
        rainProbability: data.clouds?.all || 0,
        severeAlert: null
      };
    }
  } catch (err: any) {
    console.warn('[WeatherService] OpenWeatherMap attempt failed:', err.message);
  }

  return null;
}
