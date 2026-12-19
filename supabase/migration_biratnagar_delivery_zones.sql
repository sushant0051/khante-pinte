-- Biratnagar Rs. 100 and Rs. 150 Delivery Zones Seed
INSERT INTO public.delivery_zones (name, charge, keywords, is_active)
VALUES
  -- Rs. 100 Delivery Areas
  ('Buspark', 100, 'buspark, bus park, biratnagar buspark', true),
  ('Pichara', 100, 'pichara, pichhara', true),
  ('Panchamukhi Chowk', 100, 'panchamukhi, panchamukhi chowk', true),
  ('Janapath', 100, 'janapath, janapath tole', true),
  ('Kamat Chowk', 100, 'kamat, kamat chowk', true),
  ('Sukrabare', 100, 'sukrabare, shukrabare, sukrabare hat', true),
  ('Roadses', 100, 'roadses, roadcess, roadses chowk, roadcess chowk', true),
  ('Koshi Project', 100, 'koshi project, koshi', true),
  ('Covid', 100, 'covid, covid hospital, koshi covid', true),
  ('Degree Campus Area', 100, 'digree campus, degree campus, degree campus area, mahendra morang', true),
  ('Sastham', 100, 'sastham, shastham', true),
  ('Veterinary Chowk', 100, 'bhetenary, bhetenary chowk, veterinary, veterinary chowk', true),
  ('Panchali', 100, 'panchali, panchali chowk', true),
  ('Prasasan Chowk', 100, 'prasasan, prasasan chowk, prashasan chowk, cdo office', true),
  -- Rs. 150 Delivery Areas
  ('Rani', 150, 'rani, rani bazar, rani border', true),
  ('Jogbani', 150, 'jogbani, jogbani border', true),
  ('Mills Area', 150, 'mills area, mills, jute mill', true),
  ('Maiti Nepal', 150, 'maiti nepal, maiti', true),
  ('Adarsha Tole', 150, 'adarsa tole, adarsha tole, adarsa, adarsha', true),
  ('Oil Nigam', 150, 'ayal nigam, oil nigam, nepal oil corporation, noc', true),
  ('Dudh Faram', 150, 'dudh faram, dudh farm, milk farm', true),
  ('Dhat', 150, 'dhat, dhat chowk', true),
  ('Tanki', 150, 'tanki, tankisinuwari, tanki sinuwari', true),
  ('Barampura', 150, 'barampura, brahmapura, barhampura', true),
  ('Football Chowk', 150, 'futbalchowk, futbal chowk, football chowk', true),
  ('Pushpalal Chowk', 150, 'pushpalal, pushpalal chowk, pushpa lal chowk', true)
ON CONFLICT DO NOTHING;
