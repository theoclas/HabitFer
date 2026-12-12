import { computeEntry, type FoodForEntry } from '../entry.utils';
import { classifyItem, entryInputFor, mealForTime, ToolInputError, type FoodItem } from './tool-items';

const per100 = { kcal: 200, protein: 10, fat: 5, carbs: 30, fiber: 2, sugar: null, sodium: null };

const arepa: FoodForEntry = {
  id: 'arepa',
  name: 'Arepa de maíz',
  ...per100,
  portions: [
    { id: 'p1', label: 'Arepa pequeña', grams: 56, isDefault: true },
    { id: 'p2', label: 'Arepa mediana', grams: 80, isDefault: false },
  ],
  parts: [],
};

const bandeja: FoodForEntry = {
  id: 'bandeja',
  name: 'Bandeja paisa',
  ...per100,
  portions: [{ id: 'plato', label: 'Plato', grams: 800, isDefault: true }],
  parts: [
    { id: 'a', label: 'Arroz', grams: 300, foodId: 'arroz', food: per100 },
    { id: 'b', label: 'Frijoles', grams: 500, foodId: 'frijol', food: per100 },
  ],
};

const food = (over: Partial<FoodItem> = {}): FoodItem => ({ kind: 'food', foodId: 'arepa', prep: null, oilGrams: null, ...over });

describe('comida por la hora de Colombia', () => {
  it('desayuno, medias nueves, almuerzo, onces y comida', () => {
    expect(mealForTime(7, 30)).toBe('DESAYUNO');
    expect(mealForTime(10, 15)).toBe('MEDIAS_NUEVES');
    expect(mealForTime(12, 45)).toBe('ALMUERZO');
    expect(mealForTime(16)).toBe('ONCES');
    expect(mealForTime(19, 30)).toBe('COMIDA');
    expect(mealForTime(1)).toBe('COMIDA');
  });
});

describe('qué es cada elemento', () => {
  it('con alimento_id es de la base', () => {
    expect(classifyItem({ alimento_id: ' arepa ', gramos: 90, preparacion: 'ASADO' }, 1)).toEqual({
      kind: 'food',
      foodId: 'arepa',
      grams: 90,
      medida: undefined,
      quantity: undefined,
      prep: 'ASADO',
      oilGrams: null,
    });
  });

  it('sin id, con nombre y kcal, es un estimado redondeado', () => {
    expect(classifyItem({ nombre: '  Ajiaco   santafereño ', kcal: 512.6, proteina_g: 30.04, grasa_g: 12.26 }, 2)).toEqual({
      kind: 'quick',
      name: 'Ajiaco santafereño',
      kcal: 513,
      protein: 30,
      fat: 12.3,
      carbs: 0,
    });
  });

  it('sin id ni kcal es un error que dice cuál elemento', () => {
    expect(() => classifyItem({ nombre: 'Algo' }, 3)).toThrow(ToolInputError);
    expect(() => classifyItem({ nombre: 'Algo' }, 3)).toThrow(/elemento 3/);
  });
});

describe('cantidad de un alimento de la base', () => {
  it('medida por su nombre (sin importar tildes ni mayúsculas) y cantidad', () => {
    const input = entryInputFor(arepa, food({ medida: 'arepa MEDIANA', quantity: 2 }), 1);
    expect(input).toMatchObject({ portionId: 'p2', quantity: 2 });
    expect(computeEntry(arepa, input).grams).toBe(160);
  });

  it('una medida que no existe dice cuáles hay', () => {
    expect(() => entryInputFor(arepa, food({ medida: 'arepa gigante' }), 4)).toThrow(/Arepa pequeña.*56 g.*Arepa mediana/);
  });

  it('gramos son el total que se comió', () => {
    const v = computeEntry(arepa, entryInputFor(arepa, food({ grams: 150, quantity: 3 }), 1));
    expect(v.grams).toBe(150);
    expect(v.totals.kcal).toBe(300);
  });

  it('sin gramos ni medida va la medida por defecto × cantidad', () => {
    expect(computeEntry(arepa, entryInputFor(arepa, food({ quantity: 2 }), 1)).grams).toBe(112);
  });

  it('un plato por partes se anota por platos: 600 g de un plato de 800 g son 0,75', () => {
    const it = food({ foodId: 'bandeja', grams: 600 });
    expect(entryInputFor(bandeja, it, 1)).toMatchObject({ quantity: 0.75 });
    expect(computeEntry(bandeja, entryInputFor(bandeja, it, 1)).grams).toBe(600);
    expect(entryInputFor(bandeja, food({ foodId: 'bandeja', quantity: 2, grams: 600 }), 1)).toMatchObject({ quantity: 2 });
  });

  it('frito con aceite suma sus calorías', () => {
    const v = computeEntry(arepa, entryInputFor(arepa, food({ grams: 100, prep: 'FRITO', oilGrams: 5 }), 1));
    expect(v.totals.kcal).toBe(245);
    expect(v.prep).toBe('FRITO');
  });
});
