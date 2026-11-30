import { FoodImageMatcher, type MatchableFoodImage } from './food-image-matcher';

const matcher = new FoodImageMatcher([
  { code: 'BURGER', group: 'DISH', aliases: ['burger', 'برجر', 'hamburger'] },
  { code: 'CHICKEN', group: 'PROTEIN', aliases: ['chicken', 'فراخ', 'pollo'] },
  { code: 'BEEF', group: 'PROTEIN', aliases: ['beef', 'لحم بقري', 'manzo'] },
  { code: 'PIZZA', group: 'DISH', aliases: ['pizza', 'بيتزا'] },
  { code: 'MARGHERITA', group: 'DISH', aliases: ['margherita pizza', 'بيتزا مارجريتا'] },
  { code: 'RAW', group: 'PREPARATION', aliases: ['raw', 'نيء'] },
  { code: 'READY_TO_SERVE', group: 'PREPARATION', aliases: ['ready to serve'] },
  { code: 'MILK', group: 'INGREDIENT', aliases: ['milk', 'latte'] },
  { code: 'LATTE', group: 'DRINK', aliases: ['latte', 'لاتيه'] },
]);

function image(id: string, names: string[], tagCodes: string[], categoryNames = ['Burger', 'برجر']): MatchableFoodImage {
  return { id, names, tagCodes, categoryNames, subcategoryNames: [], revision: 1, assetPath: '/media/' + id + '.jpg' };
}
const chicken = image('chicken', ['Chicken Burger', 'برجر فراخ'], ['CHICKEN', 'BURGER', 'READY_TO_SERVE']);
const beef = image('beef', ['Beef Burger'], ['BEEF', 'BURGER', 'READY_TO_SERVE']);
const pizza = image('pizza', ['Margherita Pizza'], ['MARGHERITA', 'READY_TO_SERVE'], ['Pizza', 'بيتزا']);

describe('FoodImageMatcher', () => {
  it('matches full multilingual product identity, not a broad category', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['برجر فراخ', 'Chicken burger'] }, [beef, chicken])).toEqual([chicken]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['pollo hamburger'] }, [beef, chicken])).toEqual([chicken]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Burger'] }, [beef, chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Special mix'], categoryNames: ['Burger'] }, [beef, chicken])).toEqual([]);
  });

  it('refuses unknown qualifiers and conflicting ingredients or translations', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['Seafood pizza'] }, [pizza])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger', 'Beef burger'] }, [beef, chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'], descriptions: ['Beef'] }, [chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'], categoryNames: ['Pizza'] }, [chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'] }, [{ ...chicken, tagCodes: ['BEEF', 'BURGER'] }])).toEqual([]);
  });

  it('does not confuse raw presentation or ambiguous aliases', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'] }, [{ ...chicken, tagCodes: ['CHICKEN', 'BURGER', 'RAW'] }])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['latte'] }, [image('latte', ['Latte'], ['LATTE'])])).toEqual([]);
  });

  it('selects representative category images by reviewed taxonomy and caps results', () => {
    const photos = [chicken, beef, pizza, { ...chicken, id: 'a' }, { ...chicken, id: 'b' }];
    expect(matcher.match({ kind: 'CATEGORY', names: ['برجر'] }, photos).map((row) => row.id)).toEqual(['a', 'b', 'beef']);
    expect(matcher.match({ kind: 'CATEGORY', names: ['Unknown category'] }, photos)).toEqual([]);
  });
});
